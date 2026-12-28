-- People (/people, code lib/reviews) : entretiens des salariés de Coachello.
-- Une année = un kick-off (objectifs), trois check-ins trimestriels (Q1 à Q3)
-- et un bilan annuel. Chaque review a deux côtés (salarié, manager) remplis à
-- l'aveugle, puis un 1:1, un compte-rendu du manager et un accusé de lecture.
--
-- Confidentiel : ces tables ne sont lues que par lib/reviews/ (règles d'accès
-- dans lib/reviews/access.ts). Aucun outil CoachelloAI, Agents ni MCP n'y
-- accède (décision du 2026-12-22). Migration à appliquer à la main dans
-- l'éditeur SQL de Supabase.

-- Qui participe et qui est son manager. Table à part de `users` : concept
-- propre à People (même logique que is_sales / sales_roles, qu'on ne mélange pas).
CREATE TABLE IF NOT EXISTS review_members (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  manager_id UUID REFERENCES users(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  job_title TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT review_members_not_own_manager CHECK (manager_id IS NULL OR manager_id <> user_id)
);
CREATE INDEX IF NOT EXISTS review_members_manager_idx ON review_members (manager_id);

-- Réglages, une seule ligne : liste RH (lit tout le contenu), mode Slack,
-- textes des messages modifiés, rappels par défaut, historique des changements.
CREATE TABLE IF NOT EXISTS review_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  hr_user_ids UUID[] NOT NULL DEFAULT '{}',
  slack_mode TEXT NOT NULL DEFAULT 'test' CHECK (slack_mode IN ('off', 'test', 'on')),
  messages JSONB NOT NULL DEFAULT '{}'::jsonb,
  reminder_days INT[] NOT NULL DEFAULT '{-3,0,3}',
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
INSERT INTO review_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

-- Questions par type d'entretien. Pas de ligne = modèle par défaut du code
-- (lib/reviews/templates.ts).
CREATE TABLE IF NOT EXISTS review_templates (
  kind TEXT PRIMARY KEY CHECK (kind IN ('kickoff', 'quarterly', 'year_end')),
  questions JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

-- Une campagne = un type d'entretien pour un groupe de personnes, avec ses
-- dates. `questions` est la copie figée du modèle à l'ouverture : modifier un
-- modèle ne touche jamais une campagne ouverte.
CREATE TABLE IF NOT EXISTS review_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('kickoff', 'quarterly', 'year_end')),
  year INT NOT NULL,
  quarter INT CHECK (quarter BETWEEN 1 AND 3),
  name TEXT NOT NULL,
  intro TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'open', 'closed')),
  opens_on DATE NOT NULL,
  due_on DATE NOT NULL,
  meeting_by DATE NOT NULL,
  reminder_days INT[] NOT NULL DEFAULT '{-3,0,3}',
  participant_ids UUID[] NOT NULL DEFAULT '{}',
  questions JSONB,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS review_campaigns_status_idx ON review_campaigns (status);

-- Une review = un salarié dans une campagne. Les réponses de chaque côté sont
-- en JSON ({ objectives: { <id>: { status, comment } }, values: { <question>: valeur } }).
CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES review_campaigns(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manager_id UUID REFERENCES users(id) ON DELETE SET NULL,
  self_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  self_submitted_at TIMESTAMPTZ,
  manager_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  manager_submitted_at TIMESTAMPTZ,
  meeting_on DATE,
  summary TEXT,
  completed_at TIMESTAMPTZ,
  employee_comment TEXT,
  acknowledged_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, employee_id)
);
CREATE INDEX IF NOT EXISTS reviews_employee_idx ON reviews (employee_id);
CREATE INDEX IF NOT EXISTS reviews_manager_idx ON reviews (manager_id);

-- Objectifs d'un salarié pour une année. Un objectif abandonné après le
-- kick-off n'est jamais supprimé : il garde sa date et sa raison.
CREATE TABLE IF NOT EXISTS review_objectives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INT NOT NULL,
  title TEXT NOT NULL,
  measure TEXT,
  position INT NOT NULL DEFAULT 0,
  dropped_at TIMESTAMPTZ,
  dropped_reason TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS review_objectives_employee_year_idx ON review_objectives (employee_id, year);

-- Journal des messages Slack. La clé est réservée avant l'envoi (jamais deux
-- fois le même message) et préfixée par le mode (test / on) : un envoi de test
-- ne bloque pas l'envoi réel. 3 essais au plus, l'erreur reste visible dans le
-- suivi de campagne.
CREATE TABLE IF NOT EXISTS review_notifications (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  campaign_id UUID REFERENCES review_campaigns(id) ON DELETE CASCADE,
  review_id UUID REFERENCES reviews(id) ON DELETE CASCADE,
  recipient_id UUID REFERENCES users(id) ON DELETE SET NULL,
  slack_ts TEXT,
  error TEXT,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS review_notifications_campaign_idx ON review_notifications (campaign_id);
CREATE INDEX IF NOT EXISTS review_notifications_review_idx ON review_notifications (review_id);
