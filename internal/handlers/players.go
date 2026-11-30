package handlers

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"ff-stats-tracker/internal/models"

	"github.com/gofiber/fiber/v2"
	"github.com/jackc/pgx/v5"
)

func (h *Handlers) CreatePlayer(c *fiber.Ctx) error {
	var req models.PlayerCreateRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Invalid request body",
			},
		})
	}

	// Find team by name
	var teamID int
	// this season's row for the team name (names repeat every season; an unordered pick linked games to S1 rows)
	teamQuery := "SELECT id FROM statstracker.teams WHERE name = $1 AND is_deleted = false ORDER BY (season = $2) DESC, id DESC LIMIT 1"
	err := h.db.QueryRow(context.Background(), teamQuery, req.TeamName, req.Season).Scan(&teamID)
	if err != nil {
		return c.Status(404).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: fmt.Sprintf("Team '%s' not found", req.TeamName),
			},
		})
	}

	// Set defaults
	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	now := time.Now()
	
	// Check if a player with the same name already exists (case-insensitive)
	var existingCanonicalID *int
	canonicalQuery := `
		SELECT canonical_player_id 
		FROM statstracker.players 
		WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) 
		AND is_deleted = false 
		LIMIT 1
	`
	err = h.db.QueryRow(context.Background(), canonicalQuery, req.Name).Scan(&existingCanonicalID)
	// If no existing player found, that's okay - we'll set canonical_player_id to the new player's ID after insertion
	
	player := models.Player{
		Name:              req.Name,
		TeamID:            teamID,
		Season:            req.Season,
		IsActive:          isActive,
		JerseyNumber:      req.JerseyNumber,
		CanonicalPlayerID: existingCanonicalID, // Will be nil if this is a new person
		BaseModel: models.BaseModel{
			Version:   1,
			IsDeleted: false,
			CreatedAt: now,
			UpdatedAt: now,
		},
	}

	query := `
		INSERT INTO statstracker.players (name, team_id, season, is_active, jersey_number, canonical_player_id, version, is_deleted, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING id
	`

	var id int
	err = h.db.QueryRow(context.Background(), query,
		player.Name, player.TeamID, player.Season, player.IsActive, player.JerseyNumber, player.CanonicalPlayerID,
		player.Version, player.IsDeleted, player.CreatedAt, player.UpdatedAt,
	).Scan(&id)

	if err != nil {
		return c.Status(500).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Failed to create player",
			},
		})
	}

	player.ID = id
	
	// If this is a new person (no existing canonical_player_id), set it to their own ID
	if player.CanonicalPlayerID == nil {
		// person row first: players.canonical_player_id -> people.id once the backfill FK exists
		if _, err := h.db.Exec(context.Background(),
			`INSERT INTO statstracker.people (id, name) VALUES ($1, TRIM($2)) ON CONFLICT (id) DO NOTHING`, id, player.Name); err != nil {
			fmt.Printf("Warning: Failed to create person for new player %d: %v\n", id, err)
		}
		updateCanonicalQuery := `
			UPDATE statstracker.players 
			SET canonical_player_id = $1 
			WHERE id = $1
		`
		_, err = h.db.Exec(context.Background(), updateCanonicalQuery, id)
		if err != nil {
			// Log error but don't fail the request
			fmt.Printf("Warning: Failed to set canonical_player_id for new player %d: %v\n", id, err)
		}
		player.CanonicalPlayerID = &id
	}

	return c.Status(201).JSON(models.PlayerResponse{
		BaseResponse: models.BaseResponse{
			Success: true,
			Message: "Player created successfully",
		},
		Data: &player,
	})
}

func (h *Handlers) GetPlayers(c *fiber.Ctx) error {
	skip, _ := strconv.Atoi(c.Query("skip", "0"))
	limit, _ := strconv.Atoi(c.Query("limit", "100"))
	includeDeleted := c.Query("include_deleted", "false") == "true"

	whereClause := "WHERE p.is_deleted = false"
	if includeDeleted {
		whereClause = ""
	}

	query := fmt.Sprintf(`
		SELECT p.id, p.name, p.team_id, p.season, p.is_active, p.jersey_number, p.canonical_player_id,
		       p.version, p.is_deleted, p.created_at, p.updated_at, p.deleted_at,
		       t.name as team_name
		FROM players p
		LEFT JOIN teams t ON p.team_id = t.id
		%s
		ORDER BY p.id
		LIMIT $1 OFFSET $2
	`, whereClause)

	args := []interface{}{limit, skip}

	rows, err := h.db.Query(context.Background(), query, args...)
	if err != nil {
		return c.Status(500).JSON(models.BaseResponse{
			Success: false,
			Message: "Failed to fetch players",
		})
	}
	defer rows.Close()

	var players []models.PlayerWithTeam
	for rows.Next() {
		var player models.PlayerWithTeam
		var teamName *string
		err := rows.Scan(
			&player.ID, &player.Name, &player.TeamID, &player.Season, &player.IsActive, &player.JerseyNumber, &player.CanonicalPlayerID,
			&player.Version, &player.IsDeleted, &player.CreatedAt, &player.UpdatedAt, &player.DeletedAt,
			&teamName,
		)
		if err != nil {
			return c.Status(500).JSON(models.BaseResponse{
				Success: false,
				Message: "Failed to scan player data",
			})
		}
		if teamName != nil {
			player.TeamName = *teamName
		}
		players = append(players, player)
	}

	return c.JSON(players)
}

func (h *Handlers) GetPlayer(c *fiber.Ctx) error {
	id, err := strconv.Atoi(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Invalid player ID",
			},
		})
	}

	includeDeleted := c.Query("include_deleted", "false") == "true"

	whereClause := "WHERE p.id = $1 AND p.is_deleted = false"
	args := []interface{}{id}
	if includeDeleted {
		whereClause = "WHERE p.id = $1"
	}

	query := fmt.Sprintf(`
		SELECT p.id, p.name, p.team_id, p.season, p.is_active, p.jersey_number, p.canonical_player_id,
		       p.version, p.is_deleted, p.created_at, p.updated_at, p.deleted_at,
		       t.name as team_name
		FROM players p
		LEFT JOIN teams t ON p.team_id = t.id
		%s
	`, whereClause)

	var player models.PlayerWithTeam
	var teamName *string
	err = h.db.QueryRow(context.Background(), query, args...).Scan(
		&player.ID, &player.Name, &player.TeamID, &player.Season, &player.IsActive, &player.JerseyNumber, &player.CanonicalPlayerID,
		&player.Version, &player.IsDeleted, &player.CreatedAt, &player.UpdatedAt, &player.DeletedAt,
		&teamName,
	)

	if err != nil {
		return c.Status(404).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Player not found",
			},
		})
	}

	if teamName != nil {
		player.TeamName = *teamName
	}

	return c.JSON(models.PlayerResponse{
		BaseResponse: models.BaseResponse{
			Success: true,
			Message: "Player retrieved successfully",
		},
		Data: &player.Player,
	})
}

func (h *Handlers) UpdatePlayer(c *fiber.Ctx) error {
	id, err := strconv.Atoi(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Invalid player ID",
			},
		})
	}

	version, err := strconv.Atoi(c.Query("version"))
	if err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Version parameter is required",
			},
		})
	}

	var req models.PlayerUpdateRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Invalid request body",
			},
		})
	}

	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || utf8.RuneCountInString(name) > 255 {
			return c.Status(400).JSON(models.PlayerResponse{
				BaseResponse: models.BaseResponse{Success: false, Message: "Name is required (255 characters max)"},
			})
		}
		req.Name = &name
	}

	// the row update and the person-name sync commit together
	ctx := c.Context()
	tx, err := h.db.Begin(ctx)
	if err != nil {
		log.Printf("UpdatePlayer %d begin: %v", id, err)
		return c.Status(500).JSON(models.PlayerResponse{BaseResponse: models.BaseResponse{Success: false, Message: "Failed to update player"}})
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after commit

	// Check if player exists and get current version (row locked until commit)
	var currentVersion, personID int
	var oldName string
	checkQuery := "SELECT version, name, COALESCE(canonical_player_id, id) FROM statstracker.players WHERE id = $1 AND is_deleted = false FOR UPDATE"
	err = tx.QueryRow(ctx, checkQuery, id).Scan(&currentVersion, &oldName, &personID)
	if err != nil {
		return c.Status(404).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Player not found",
			},
		})
	}

	// Check version for optimistic locking
	if currentVersion != version {
		return c.Status(409).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Record has been modified. Please refresh and try again.",
			},
		})
	}

	// Handle team name update if provided
	if req.TeamName != nil {
		var teamID int
		teamQuery := "SELECT id FROM statstracker.teams WHERE name = $1 AND is_deleted = false"
		err = tx.QueryRow(ctx, teamQuery, *req.TeamName).Scan(&teamID)
		if err != nil {
			return c.Status(404).JSON(models.PlayerResponse{
				BaseResponse: models.BaseResponse{
					Success: false,
					Message: fmt.Sprintf("Team '%s' not found", *req.TeamName),
				},
			})
		}
		req.TeamID = &teamID
	}

	// Build update query dynamically
	setParts := []string{"version = version + 1", "updated_at = $1"}
	args := []interface{}{time.Now()}
	argIndex := 2

	if req.Name != nil {
		setParts = append(setParts, fmt.Sprintf("name = $%d", argIndex))
		args = append(args, *req.Name)
		argIndex++
	}
	if req.TeamID != nil {
		setParts = append(setParts, fmt.Sprintf("team_id = $%d", argIndex))
		args = append(args, *req.TeamID)
		argIndex++
	}
	if req.Season != nil {
		setParts = append(setParts, fmt.Sprintf("season = $%d", argIndex))
		args = append(args, *req.Season)
		argIndex++
	}
	if req.IsActive != nil {
		setParts = append(setParts, fmt.Sprintf("is_active = $%d", argIndex))
		args = append(args, *req.IsActive)
		argIndex++
	}
	if req.JerseyNumber != nil {
		setParts = append(setParts, fmt.Sprintf("jersey_number = $%d", argIndex))
		args = append(args, *req.JerseyNumber)
		argIndex++
	}

	args = append(args, id)
	updateQuery := fmt.Sprintf(`
		UPDATE statstracker.players
		SET %s
		WHERE id = $%d AND is_deleted = false
		RETURNING id, name, team_id, season, is_active, jersey_number, canonical_player_id, version, is_deleted, created_at, updated_at, deleted_at
	`, strings.Join(setParts, ", "), argIndex)

	var player models.Player
	err = tx.QueryRow(ctx, updateQuery, args...).Scan(
		&player.ID, &player.Name, &player.TeamID, &player.Season, &player.IsActive, &player.JerseyNumber, &player.CanonicalPlayerID,
		&player.Version, &player.IsDeleted, &player.CreatedAt, &player.UpdatedAt, &player.DeletedAt,
	)
	if err == nil && req.Name != nil && *req.Name != oldName {
		err = syncPersonName(ctx, tx, personID, id, oldName, *req.Name)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Printf("UpdatePlayer %d: %v", id, err)
	}

	if err != nil {
		return c.Status(500).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Failed to update player",
			},
		})
	}

	return c.JSON(models.PlayerResponse{
		BaseResponse: models.BaseResponse{
			Success: true,
			Message: "Player updated successfully",
		},
		Data: &player,
	})
}

// syncPersonName: a player row is one season of a person, and the name is the person's. Renaming any season
// renames the person (people.name, which every public page shows) and that person's other live season rows that
// still carry the old name. A season row with a different name was named on purpose and is left alone; the
// nickname and the unused players.display_name are never touched.
func syncPersonName(ctx context.Context, tx pgx.Tx, personID, playerID int, oldName, newName string) error {
	if _, err := tx.Exec(ctx, `UPDATE statstracker.people SET name = $2, updated_at = NOW() WHERE id = $1`, personID, newName); err != nil {
		return err
	}
	// version bump: an open edit form for those rows gets a 409 instead of writing the old name back
	_, err := tx.Exec(ctx, `UPDATE statstracker.players SET name = $3, version = version + 1, updated_at = NOW()
		WHERE COALESCE(canonical_player_id, id) = $1 AND id <> $2 AND is_deleted = false
		  AND LOWER(TRIM(name)) = LOWER(TRIM($4))`, personID, playerID, newName, oldName)
	return err
}

func (h *Handlers) DeletePlayer(c *fiber.Ctx) error {
	id, err := strconv.Atoi(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Invalid player ID",
			},
		})
	}

	version, err := strconv.Atoi(c.Query("version"))
	if err != nil {
		return c.Status(400).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Version parameter is required",
			},
		})
	}

	// Check if player exists and get current version
	var currentVersion int
	checkQuery := "SELECT version FROM statstracker.players WHERE id = $1 AND is_deleted = false"
	err = h.db.QueryRow(context.Background(), checkQuery, id).Scan(&currentVersion)
	if err != nil {
		return c.Status(404).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Player not found",
			},
		})
	}

	// Check version for optimistic locking
	if currentVersion != version {
		return c.Status(409).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Record has been modified. Please refresh and try again.",
			},
		})
	}

	// Soft delete
	now := time.Now()
	updateQuery := `
		UPDATE players 
		SET is_deleted = true, deleted_at = $1, version = version + 1, updated_at = $1
		WHERE id = $2 AND is_deleted = false
	`

	_, err = h.db.Exec(context.Background(), updateQuery, now, id)
	if err != nil {
		return c.Status(500).JSON(models.PlayerResponse{
			BaseResponse: models.BaseResponse{
				Success: false,
				Message: "Failed to delete player",
			},
		})
	}

	return c.JSON(models.PlayerResponse{
		BaseResponse: models.BaseResponse{
			Success: true,
			Message: "Player deleted successfully",
		},
	})
}
