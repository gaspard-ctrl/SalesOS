-- Refresh incrémental des fiches clients (lib/clients/refresh-delta.ts, plan
-- __documentation/llm-cost-reduction-plan.md, levier L1).
-- fields_extracted_at : dernière extraction IA des fields et programmes (le
--   prochain refresh ne lit que ce qui est arrivé depuis).
-- full_extracted_at : dernière relecture complète du compte (relue au moins
--   une fois par trimestre).
-- Sans ces colonnes, le refresh reste en lecture complète (comportement d'avant).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS fields_extracted_at TIMESTAMPTZ;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS full_extracted_at TIMESTAMPTZ;
