const { slugify } = require("../lib/slug");

/**
 * Table definitions. Every statement is CREATE TABLE IF NOT EXISTS, so running them again is safe.
 * List-like fields (team sizes, maps, rules, prize breakup) are stored as JSON text in TEXT columns,
 * which works the same on MySQL and MariaDB (XAMPP).
 */

/**
 * Admin-panel accounts. Kept separate from player accounts.
 * `role` is never shown to normal admins, only a super admin can see who is what.
 */
const ADMIN_USERS_TABLE = `
CREATE TABLE IF NOT EXISTS admin_users (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(100) NOT NULL,
  email         VARCHAR(191) NOT NULL,
  phone         VARCHAR(15)  NULL,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('super_admin','admin') NOT NULL DEFAULT 'admin',
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  token_version INT UNSIGNED NOT NULL DEFAULT 0,
  last_login_at DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * Player (normal site user) accounts. A SEPARATE table from admin_users: admins never go in here
 * and players never go in admin_users, even if the same email is used in both.
 * Players sign in with Google only: google_uid is the Firebase user id. password_hash is unused (kept NULL).
 */
const PLAYERS_TABLE = `
CREATE TABLE IF NOT EXISTS players (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(100) NOT NULL,
  email         VARCHAR(191) NOT NULL,
  phone         VARCHAR(15)  NULL,
  password_hash VARCHAR(255) NULL,
  google_uid    VARCHAR(128) NULL,
  avatar_url    VARCHAR(500) NULL,
  ign           VARCHAR(24)  NULL,
  game_ids      TEXT         NULL,
  wallet_balance INT UNSIGNED NOT NULL DEFAULT 0,
  is_banned     TINYINT(1)   NOT NULL DEFAULT 0,
  token_version INT UNSIGNED NOT NULL DEFAULT 0,
  last_login_at DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_players_email (email),
  UNIQUE KEY uq_players_google_uid (google_uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Games the platform runs tournaments for. `id` is the URL slug (e.g. "bgmi"). */
const GAMES_TABLE = `
CREATE TABLE IF NOT EXISTS games (
  id              VARCHAR(20)  NOT NULL,
  name            VARCHAR(60)  NOT NULL,
  short_name      VARCHAR(16)  NOT NULL,
  platform        ENUM('mobile','pc','console','cross_platform') NOT NULL,
  tone            ENUM('primary','accent','success','warning','danger') NOT NULL DEFAULT 'primary',
  team_sizes      TEXT         NOT NULL,
  maps            TEXT         NOT NULL,
  uid_label       VARCHAR(30)  NOT NULL,
  uid_placeholder VARCHAR(40)  NOT NULL DEFAULT '',
  image           VARCHAR(500) NULL,
  description     MEDIUMTEXT   NULL,
  slug             VARCHAR(80)  NULL,
  meta_title       VARCHAR(70)  NULL,
  meta_description VARCHAR(170) NULL,
  focus_keyword    VARCHAR(60)  NULL,
  noindex          TINYINT(1)   NOT NULL DEFAULT 0,
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_games_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Times are stored in UTC. A game can't be deleted while a tournament uses it (RESTRICT). */
const TOURNAMENTS_TABLE = `
CREATE TABLE IF NOT EXISTS tournaments (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  title           VARCHAR(60)  NOT NULL,
  game_id         VARCHAR(20)  NOT NULL,
  team_size       TINYINT UNSIGNED NOT NULL,
  map             VARCHAR(60)  NOT NULL,
  image           VARCHAR(500) NULL,
  entry_fee       INT UNSIGNED NOT NULL DEFAULT 0,
  prize_pool      INT UNSIGNED NOT NULL DEFAULT 0,
  prize_breakup   TEXT         NOT NULL,
  survival_based  TINYINT(1)   NOT NULL DEFAULT 1, -- prizes by placement (prize_pool + prize_breakup)
  kill_based      TINYINT(1)   NOT NULL DEFAULT 0, -- prizes by kills (per_kill_prize); both can be on
  per_kill_prize  INT UNSIGNED NOT NULL DEFAULT 0, -- rupees per kill
  per_kill_points INT UNSIGNED NOT NULL DEFAULT 0, -- unused (scoring is placement only); kept so older databases still match
  slots           SMALLINT UNSIGNED NOT NULL,
  filled_slots    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  start_time      DATETIME     NOT NULL,
  status          ENUM('upcoming','live','completed','cancelled') NOT NULL DEFAULT 'upcoming',
  rules           TEXT         NOT NULL,
  room_id         VARCHAR(12)  NULL,
  room_pass       VARCHAR(20)  NULL,
  slug             VARCHAR(80)  NULL,
  meta_title       VARCHAR(70)  NULL,
  meta_description VARCHAR(170) NULL,
  focus_keyword    VARCHAR(60)  NULL,
  noindex          TINYINT(1)   NOT NULL DEFAULT 0,
  created_by      INT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_tournaments_status_start (status, start_time),
  KEY ix_tournaments_game (game_id),
  UNIQUE KEY uq_tournaments_slug (slug),
  CONSTRAINT fk_tournaments_game FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Final standings. Deleted together with the tournament. */
const TOURNAMENT_RESULTS_TABLE = `
CREATE TABLE IF NOT EXISTS tournament_results (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tournament_id    INT UNSIGNED NOT NULL,
  position         SMALLINT UNSIGNED NOT NULL,
  team_name        VARCHAR(40)  NOT NULL,
  kills            SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  placement_points INT UNSIGNED NOT NULL DEFAULT 0,
  total_points     INT UNSIGNED NOT NULL DEFAULT 0,
  prize            INT UNSIGNED NOT NULL DEFAULT 0, -- full amount to pay
  kill_prize       INT UNSIGNED NOT NULL DEFAULT 0, -- part of prize that came from kills
  PRIMARY KEY (id),
  KEY ix_results_tournament (tournament_id, position),
  CONSTRAINT fk_results_tournament FOREIGN KEY (tournament_id) REFERENCES tournaments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * Wallet ledger: every change to a player's balance, with the balance after it.
 * amount > 0 = money in, < 0 = money out. `reference` is unique, so the same Razorpay payment,
 * prize or refund can never be credited twice.
 */
const WALLET_TRANSACTIONS_TABLE = `
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id     INT UNSIGNED NOT NULL,
  type          ENUM('deposit','entry_fee','prize','refund','withdrawal','admin_credit','admin_debit') NOT NULL,
  amount        INT          NOT NULL,
  balance_after INT UNSIGNED NOT NULL,
  tournament_id INT UNSIGNED NULL,
  reference     VARCHAR(100) NULL,
  description   VARCHAR(200) NOT NULL,
  admin_id      INT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wallet_tx_reference (reference),
  KEY ix_wallet_tx_player (player_id, id),
  CONSTRAINT fk_wallet_tx_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Razorpay orders for "Add money". Amount in rupees. */
const PAYMENT_ORDERS_TABLE = `
CREATE TABLE IF NOT EXISTS payment_orders (
  id                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id           INT UNSIGNED NOT NULL,
  razorpay_order_id   VARCHAR(64)  NOT NULL,
  amount              INT UNSIGNED NOT NULL,
  status              ENUM('created','paid','failed') NOT NULL DEFAULT 'created',
  razorpay_payment_id VARCHAR(64)  NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at             DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payment_orders_order (razorpay_order_id),
  KEY ix_payment_orders_player (player_id),
  CONSTRAINT fk_payment_orders_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** A player's team in a tournament. Entry fee is paid from the wallet when joining. */
const TOURNAMENT_REGISTRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS tournament_registrations (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tournament_id INT UNSIGNED NOT NULL,
  player_id     INT UNSIGNED NOT NULL,
  team_name     VARCHAR(40)  NOT NULL,
  players       TEXT         NOT NULL,
  entry_fee     INT UNSIGNED NOT NULL DEFAULT 0,
  status        ENUM('paid','refunded','removed') NOT NULL DEFAULT 'paid', -- removed = by an admin, no fee to refund
  removed_at    DATETIME     NULL, -- set when an admin removed the team (refunded or not)
  remove_reason VARCHAR(200) NULL,
  removed_by    INT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_reg_player (tournament_id, player_id),
  UNIQUE KEY uq_reg_team (tournament_id, team_name),
  KEY ix_reg_player (player_id),
  CONSTRAINT fk_reg_tournament FOREIGN KEY (tournament_id) REFERENCES tournaments (id) ON DELETE CASCADE,
  CONSTRAINT fk_reg_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Withdrawal requests. Money leaves the wallet only when an admin marks the request completed. */
const WITHDRAWAL_REQUESTS_TABLE = `
CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id      INT UNSIGNED NOT NULL,
  amount         INT UNSIGNED NOT NULL,
  method         ENUM('upi','bank') NOT NULL,
  upi_id         VARCHAR(60)  NULL,
  account_name   VARCHAR(100) NULL,
  account_number VARCHAR(20)  NULL,
  ifsc           VARCHAR(11)  NULL,
  status         ENUM('pending','completed','rejected') NOT NULL DEFAULT 'pending',
  admin_note     VARCHAR(200) NULL,
  processed_by   INT UNSIGNED NULL,
  processed_at   DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_withdrawals_status (status, id),
  KEY ix_withdrawals_player (player_id, id),
  CONSTRAINT fk_withdrawals_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/**
 * Blog articles and news. `type` keeps them apart; a slug is unique within its type (/blog/<slug>, /news/<slug>).
 * `content` is sanitized rich-text HTML from the admin editor; its images live on Cloudinary.
 */
const POSTS_TABLE = `
CREATE TABLE IF NOT EXISTS posts (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  type             ENUM('blog','news') NOT NULL,
  title            VARCHAR(120) NOT NULL,
  excerpt          VARCHAR(300) NOT NULL,
  content          MEDIUMTEXT   NOT NULL,
  image            VARCHAR(500) NULL,
  author           VARCHAR(80)  NOT NULL,
  category         VARCHAR(40)  NOT NULL,
  is_published     TINYINT(1)   NOT NULL DEFAULT 0,
  published_at     DATETIME     NOT NULL,
  slug             VARCHAR(80)  NOT NULL,
  meta_title       VARCHAR(70)  NULL,
  meta_description VARCHAR(170) NULL,
  focus_keyword    VARCHAR(60)  NULL,
  noindex          TINYINT(1)   NOT NULL DEFAULT 0,
  created_by       INT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_posts_type_slug (type, slug),
  KEY ix_posts_public (type, is_published, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** In dependency order. */
const ALL_TABLES = [ADMIN_USERS_TABLE, PLAYERS_TABLE, GAMES_TABLE, TOURNAMENTS_TABLE, TOURNAMENT_RESULTS_TABLE, WALLET_TRANSACTIONS_TABLE, PAYMENT_ORDERS_TABLE, TOURNAMENT_REGISTRATIONS_TABLE, WITHDRAWAL_REQUESTS_TABLE, POSTS_TABLE];

/** Columns added after a table first shipped: [table, column, definition]. Added to older databases on start. */
const SEO_COLUMNS = [
  ["slug", "VARCHAR(80) NULL"],
  ["meta_title", "VARCHAR(70) NULL"],
  ["meta_description", "VARCHAR(170) NULL"],
  ["focus_keyword", "VARCHAR(60) NULL"],
  ["noindex", "TINYINT(1) NOT NULL DEFAULT 0"],
];
const ADDED_COLUMNS = [
  ["players", "wallet_balance", "INT UNSIGNED NOT NULL DEFAULT 0 AFTER game_ids"],
  ["tournaments", "image", "VARCHAR(500) NULL AFTER map"],
  ["tournaments", "survival_based", "TINYINT(1) NOT NULL DEFAULT 1 AFTER prize_breakup"],
  ["tournaments", "kill_based", "TINYINT(1) NOT NULL DEFAULT 0 AFTER survival_based"],
  ["tournaments", "per_kill_prize", "INT UNSIGNED NOT NULL DEFAULT 0 AFTER kill_based"],
  ["tournament_results", "kill_prize", "INT UNSIGNED NOT NULL DEFAULT 0 AFTER prize"],
  ["tournament_registrations", "removed_at", "DATETIME NULL AFTER status"],
  ["tournament_registrations", "remove_reason", "VARCHAR(200) NULL AFTER removed_at"],
  ["tournament_registrations", "removed_by", "INT UNSIGNED NULL AFTER remove_reason"],
  ...SEO_COLUMNS.map(([c, d]) => ["games", c, d]),
  ...SEO_COLUMNS.map(([c, d]) => ["tournaments", c, d]),
];
/** Indexes added after first release: [table, index name, DDL]. */
const ADDED_INDEXES = [
  ["games", "uq_games_slug", "ADD UNIQUE KEY uq_games_slug (slug)"],
  ["tournaments", "uq_tournaments_slug", "ADD UNIQUE KEY uq_tournaments_slug (slug)"],
];

/** Creates any missing tables and columns. `db` is a pool or a connection. Safe to run every start. */
async function ensureSchema(db) {
  for (const sql of ALL_TABLES) await db.query(sql);
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const [rows] = await db.query(
      "SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1",
      [table, column],
    );
    if (!rows.length) await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
  for (const [table, name, ddl] of ADDED_INDEXES) {
    const [rows] = await db.query(
      "SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1",
      [table, name],
    );
    if (!rows.length) await db.query(`ALTER TABLE \`${table}\` ${ddl}`);
  }
  const [[regStatus]] = await db.query(
    "SELECT COLUMN_TYPE AS type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tournament_registrations' AND COLUMN_NAME = 'status'",
  );
  if (!String(regStatus.type).includes("'removed'")) {
    await db.query("ALTER TABLE tournament_registrations MODIFY COLUMN status ENUM('paid','refunded','removed') NOT NULL DEFAULT 'paid'");
  }
  await backfillSlugs(db);
}

/** Gives every existing game/tournament a slug (games: their id; tournaments: title + id). */
async function backfillSlugs(db) {
  await db.query("UPDATE games SET slug = id WHERE slug IS NULL OR slug = ''");
  const [rows] = await db.query("SELECT id, title FROM tournaments WHERE slug IS NULL OR slug = ''");
  for (const r of rows) {
    const base = slugify(r.title, 60) || "tournament";
    await db.query("UPDATE tournaments SET slug = ? WHERE id = ?", [`${base}-${r.id}`, r.id]);
  }
}

module.exports = { ADMIN_USERS_TABLE, PLAYERS_TABLE, GAMES_TABLE, TOURNAMENTS_TABLE, TOURNAMENT_RESULTS_TABLE, ALL_TABLES, ensureSchema };
