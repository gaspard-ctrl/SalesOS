-- Usage plateforme dans la fiche client (plan __documentation/csm-metrics-adoption-plan.md §7).
-- Collecte : lib/platform/sync.ts (nuit : 2 appels kpi-metrics complets ;
-- lundi : programmes, fenêtres et ratings des entreprises reliées).
-- Les écrans et les agents lisent ces tables et clients.adoption, jamais l'API.

-- Entreprises vues dans l'appel nocturne. missing_runs = nombre de snapshots
-- nocturnes réussis d'affilée où l'entreprise manquait (2 = expirée).
CREATE TABLE IF NOT EXISTS platform_companies (
  company_id     INT         PRIMARY KEY,
  name           TEXT        NOT NULL,
  has_human      BOOLEAN     NOT NULL DEFAULT false,
  has_ai         BOOLEAN     NOT NULL DEFAULT false,
  human_users    INT,
  ai_users       INT,
  subscription_method TEXT,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  missing_since  TIMESTAMPTZ,
  missing_runs   INT         NOT NULL DEFAULT 0,
  -- Comptes de test et internes, exclus des suggestions et de la collecte.
  excluded       BOOLEAN     NOT NULL DEFAULT false,
  excluded_reason TEXT
);

-- Une entreprise plateforme = un seul client ; un client peut en avoir plusieurs
-- (Enedis + Enedis-Pilot : comptes additionnés, taux recalculés).
CREATE TABLE IF NOT EXISTS client_platform_companies (
  company_id  INT         PRIMARY KEY REFERENCES platform_companies(company_id) ON DELETE CASCADE,
  client_id   UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  method      TEXT        NOT NULL DEFAULT 'manual' CHECK (method IN ('auto', 'manual')),
  linked_by   TEXT,
  linked_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_platform_companies_client_idx ON client_platform_companies (client_id);

-- Programmes plateforme des entreprises reliées (endpoint programs, chaque lundi).
CREATE TABLE IF NOT EXISTS platform_programs (
  program_id     INT         PRIMARY KEY,
  company_id     INT         NOT NULL,
  program_name   TEXT,
  coaching_type  TEXT,
  launched       BOOLEAN,
  start_date     DATE,
  end_date       DATE,
  is_archived    BOOLEAN,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_programs_company_idx ON platform_programs (company_id);

-- Programme plateforme -> programme de la fiche (clients.programs[].id).
-- Plusieurs programmes plateforme peuvent viser le même programme (éditions).
CREATE TABLE IF NOT EXISTS platform_program_links (
  program_id         INT         PRIMARY KEY REFERENCES platform_programs(program_id) ON DELETE CASCADE,
  client_id          UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  client_program_id  TEXT        NOT NULL,
  method             TEXT        NOT NULL DEFAULT 'manual' CHECK (method IN ('auto', 'manual')),
  linked_by          TEXT,
  linked_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_program_links_client_idx ON platform_program_links (client_id);

-- Réponses brutes de l'API (payload tel quel : une formule changée se
-- recalcule sur l'historique sans rappeler l'API). program_id = 0 : niveau
-- entreprise. coaching_type = 'all' pour les ratings.
CREATE TABLE IF NOT EXISTS platform_snapshots (
  id             BIGSERIAL   PRIMARY KEY,
  snapshot_date  DATE        NOT NULL,
  source         TEXT        NOT NULL CHECK (source IN ('kpi', 'ratings')),
  company_id     INT         NOT NULL,
  program_id     INT         NOT NULL DEFAULT 0,
  coaching_type  TEXT        NOT NULL CHECK (coaching_type IN ('human', 'ai', 'all')),
  window_key     TEXT        NOT NULL,
  window_start   DATE,
  window_end     DATE,
  payload        JSONB       NOT NULL,
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  run_id         UUID,
  UNIQUE (snapshot_date, source, company_id, program_id, coaching_type, window_key)
);
CREATE INDEX IF NOT EXISTS platform_snapshots_company_idx ON platform_snapshots (company_id, snapshot_date DESC);

CREATE TABLE IF NOT EXISTS platform_runs (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         TEXT        NOT NULL CHECK (kind IN ('nightly', 'weekly', 'manual', 'initial')),
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  status       TEXT        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  calls        INT         NOT NULL DEFAULT 0,
  errors       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  -- Refresh manuel : { client_id, by }.
  scope        JSONB
);
CREATE INDEX IF NOT EXISTS platform_runs_started_idx ON platform_runs (started_at DESC);

-- Journal de chaque appel (jamais la clé) : prouve le volume promis au dev
-- plateforme et sert au plafond journalier (800). Purge à 90 jours.
CREATE TABLE IF NOT EXISTS platform_api_calls (
  id           BIGSERIAL   PRIMARY KEY,
  run_id       UUID,
  endpoint     TEXT        NOT NULL,
  params       JSONB,
  status       INT,
  duration_ms  INT,
  error        TEXT,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_api_calls_at_idx ON platform_api_calls (at DESC);

-- Alertes d'usage : une ouverte au plus par (client, programme, type).
-- program_key = '' pour le compte. Snooze : 2 jours, 1 semaine ou 2 semaines.
CREATE TABLE IF NOT EXISTS client_alerts (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  program_key    TEXT        NOT NULL DEFAULT '',
  kind           TEXT        NOT NULL,
  theme          TEXT        NOT NULL,
  severity       TEXT        NOT NULL DEFAULT 'warn',
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at    TIMESTAMPTZ,
  snoozed_until  TIMESTAMPTZ,
  snoozed_by     TEXT,
  snoozed_at     TIMESTAMPTZ,
  payload        JSONB
);
CREATE UNIQUE INDEX IF NOT EXISTS client_alerts_open_unique ON client_alerts (client_id, program_key, kind) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS client_alerts_client_idx ON client_alerts (client_id, resolved_at);

-- Résultat du calcul (lib/clients/adoption.ts), réécrit chaque nuit.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS adoption JSONB;
