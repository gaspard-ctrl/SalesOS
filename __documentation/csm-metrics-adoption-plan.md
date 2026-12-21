# Plan : CSM Metrics + adoption dans la client health

> Remplacer le Google Sheet des CSM ("CSM Suivi Cohorte Coaching v2") par une vue native
> CoachelloHQ alimentée automatiquement, et brancher l'usage plateforme dans le health score.
> Statut : **construit le 2026-12-11** (phases 0 et 1 : collecte, tables, score, onglet Usage,
> bulles (i), alertes et snooze, colonne Potential et vue Map sur /clients, outil agent), en mode
> `shadow` par défaut. **À faire avant la mise en route** : appliquer
> `supabase/migrations/platform_adoption.sql`, mettre `PLATFORM_KPI_API_KEY` dans Netlify, relier
> les comptes (modal Platform accounts). Détail des calculs : `__documentation/health-score.md`.
> Historique : API explorée le 2026-11-19, réponse du dev plateforme le 2026-11-25, liste des
> programmes ouverte le 2026-11-27, ratings ouverts (testés le 2026-12-11), plan refondu le
> 2026-12-11.
>
> **Décisions d'Arthur du 2026-12-11** : Health = **40 % Relationship + 40 % Usage + 20 %
> Satisfaction** ; Usage = une seule barre (moyenne d'Activation et Retention), le détail
> (Activation, Retention, Satisfaction) dans l'onglet **Usage** ; Impact retiré pour l'instant ;
> détail de chaque score au survol d'un bouton (i). Puis, le même jour : **Relationship = 70 % engagement + 30 % ton des
> échanges** ; satisfaction sur une échelle de 40 points par point de note (4,5 = 80, 4,0 = 60) ;
> Retention complétée par "sessions par user démarré" en attendant les champs plateforme ; potentiel
> en **Beta**, retiré de la liste (onglet Usage et vue Map seulement) ; plus de badges "New" ; label
> "Not linked" dans la colonne Status. Enfin (même jour) : vue **Programs**, programmes dépliables dans la
> liste, usage sur les cartes Program scope, **score de priorité** et risque de churn (§11), purge des
> snapshots, outil `get_portfolio_priorities`. Restent hors périmètre pour l'instant, à la demande
> d'Arthur : l'ajustement manuel ±30 et les relances Slack des fiches non validées (§17). Les sections ci-dessous qui parlent de
> 30/25/25/20, d'Impact ou d'onglet "Adoption" sont remplacées par ces décisions.

## En bref

- **Ce qu'on a** : usage par entreprise (inscrits, démarrés, activation, crédits) et par programme
  (mêmes chiffres hors crédits), satisfaction par entreprise (plateforme, sessions, AI, coachs
  Coachello vs coachs du client), filtres de dates sur les cohortes et les notes.
- **Ce qui manque** : les nouveaux champs de `kpi-metrics` acceptés le 25/11, toujours pas livrés
  le 11/12 (activité récente, sessions, complétion, fin de contrat plateforme). Et tout ce que
  Juliette demande pour les thèmes Fidélisation et Impact (drop-off par étape, learning hours,
  progression des skills, objectifs atteints, commentaires des notes, découpage par division ou
  label, thèmes de l'AI builder) : nouvelles demandes au dev (§15).
- **Dates** : chaque chiffre affiché porte sa fenêtre et sa date de fraîcheur. Les fenêtres sont
  fixes et pré-calculées (aucun appel live à la plateforme depuis un écran), ce qui tient le budget
  d'appels annoncé au dev.
- **Score** : Health = Relationship (le score actuel, inchangé) + Activation + Fidélisation +
  Satisfaction (+ Impact quand la donnée existe). En mode shadow d'abord, calé sur les comptes du
  Sheet.
- **Ordre** : phase 0 entreprise + satisfaction, phase 1 programmes, phase 2 nouveaux champs,
  phase 3 bascule du score et arrêt du Sheet.

## 1. Objectif

Aujourd'hui les CSM suivent leur portefeuille dans un Sheet rempli à la main (1 ligne = 1 programme,
33 lignes, 26 comptes) avec un health score maison, des alertes et un Top 12 des priorités.
CoachelloHQ a déjà la relation client (contacts, meetings, ton, news, Next actions) mais **aucune
donnée d'usage**. Cible : un seul endroit où le CSM voit, par client et par programme, l'activation,
la fidélisation, la satisfaction, l'impact et la relation, avec un score unique, des alertes dont
les critères sont visibles, et un potentiel de développement.

## 2. Ce que fait le Sheet aujourd'hui (et ses limites)

Source : `1C14dl1rGbsC7saqVmCHeI5Gn4aG30qHLAfhglWFu1Nk`, onglets Dashboard KPI, Suivi des Comptes,
Paramètres, Historique, Listes, Guide & Légende.

**Ce qu'il apporte (à garder)**
- Granularité **programme** (ACME · Programme principal / ACME · Fit to Lead).
- Health score = moyenne pondérée : Activation 25 % · Actifs 30 j 30 % · Complétion 25 % ·
  Satisfaction 20 %, chaque composante notée vs une cible (80 % / 50 % / 60 % / CSAT 3,0 à 4,5),
  composante sans donnée ignorée (poids redistribué), puis **ajustement CSM ±30**.
- Alertes paramétrables : activation < 60 %, engagement 30 j < 25 %, renouvellement < 90 j,
  sans contact > 45 j, crédits ≥ 90 % (upsell), **sous-consommation** (retard ≥ 20 % entre % de
  crédits consommés et % du contrat écoulé), CSAT session < 4,3, santé en baisse, données > 45 j.
- Risque churn : Élevé si HS < 40, statut À risque, ou HS < 70 avec renouvellement proche.
- Score priorité (Top 12) : (100 − HS) + 15/alerte + 20 si À risque + 20 si renouvellement proche
  + jusqu'à 20 selon l'ARR.
- Historique de snapshots pour la tendance (↑/↓ si écart > 5 points).
- Tuiles portefeuille : comptes, programmes en cours, ARR, ARR à risque, renouvellements < 90 j,
  upsell, HS moyen, % ARR sain, activation moyenne, complétion, CSAT.

**Ses limites**
- Dernière donnée au **28/09/2026** : toutes les lignes sont en "Données à rafraîchir".
- "Date dernier contact" vide sur 28 programmes : CoachelloHQ le calcule déjà (HubSpot + Claap).
- Crédits consommés / restants vides partout : l'API les fournit.
- **"% actifs 30 j / 60 j" est mal interprété.** Les valeurs sont exactement les
  `engagement_rate_30d/60d` de l'API (vérifié sur 5 comptes), c'est-à-dire "1re session dans les 30/60 jours après l'inscription". Ce n'est pas
  une activité récente. Or c'est la composante la plus lourde du score (30 %, décrite comme
  "meilleur signal d'usage réel"). Un compte où tout le monde a démarré vite puis arrêté reste vert.
  Les nouveaux champs `active_30d_count` / `active_60d_count` (§15) donneront le vrai chiffre.
- Les chiffres par programme n'étaient pas reproductibles depuis l'API (niveau entreprise) :
  sur 3 comptes, 7 users dans le Sheet vs 22 dans l'API, 29 vs 53, 14 vs 43. Possible
  depuis le 2026-11-27 (liste des programmes) : contrôle prévu au premier refresh (§16).

## 3. Les sources plateforme

Base `https://api.coachello.io/api/super-admin/csm/`, header `X-API-Key` (clé fournie par le dev
le 2026-11-19, env Netlify `PLATFORM_KPI_API_KEY`, jamais dans le code). La clé lit trois
endpoints, tout le reste répond 401. Consigne du dev : ne pas en abuser (les requêtes alimentent
aussi l'admin).

### 3.1 `kpi-metrics` (usage agrégé)

- Appel complet = ~20 s, 126 entreprises, champs agrégés **par entreprise**. Filtré sur une
  entreprise = 0,1 à 3,5 s.
- **2 appels obligatoires** : `coaching_type=human` puis `coaching_type=ai` (un `all` est refusé,
  risque de timeout). Les clients 100 % AI (3 comptes)
  n'apparaissent qu'en AI.
- Paramètres : `company_id`, `program_id`, `group_id`, `label_ids`, `coaching_type`,
  `start_date`/`end_date` (effet des dates : §4.2).
- Champs actuels : total_users, onboarding_started/completed, users_with_atleast_a_session,
  start_rate, engaged_30d/60d (+ rates), avg_days_to_first_session, avg_sessions_per_started_user,
  single_session_no_followup, clients_internal/coachello_coaches, statuts (not_started, ongoing,
  completed, paused), credits_total/used/remaining, consumption_rate, subscription_method.
- Définitions de référence : `coachello-admin-dashboard/src/modules/adminDashboard/locales/eng/kpi_metrics.json`.

**Sémantique et pièges**
- `total_users` (mode human) = users **actuellement inscrits dans un groupe de coaching humain**.
  Une cohorte terminée sort du dénominateur.
- Les **statuts** sont comptés une fois par user, mais sur une population plus large : tous les
  comptes actifs, y compris inscriptions terminées et groupes AI seuls (réponse du dev). Jamais de
  ratio statuts / total_users : on les affiche en valeur absolue.
- `engaged_30d` = 1re session dans les 30 j après l'inscription, pas une activité récente.
- Délais avant 1re session négatifs (3 comptes) : 1re session antérieure à
  l'inscription (migrations, changements de groupe, réinscriptions). Valeur < 0 = non affichée,
  jamais dans un score.
- **Expirées** : déjà exclues de l'appel complet (règle de détection : §9).
- **Comptes de test** (internes et démos) : liste d'exclusion du dev en cours de mise à
  jour, liste de secours chez nous.
- Sans réponse à ce jour : `single_session_no_followup` identique en human et en AI,
  `onboarding_completed` > `onboarding_started` sur 5 entreprises. Un compte à 150 % de conso.
- En AI : statuts à 0, crédits à null. En `license_used` : credits_total = 0, pas de taux.
- Noms parfois différents de HubSpot (nom interne, sigle, filiale).

### 3.2 `company/{company_id}/programs` (liste des programmes)

Ouvert le 2026-11-27. Une entreprise par appel.

```json
{ "company_id": 172, "total": 4,
  "programs": [{ "program_id": 1063, "program_name": "Executive coaching", "coaching_type": "human",
                 "launched": true, "start_date": "2026-05-19", "end_date": null, "is_archived": false }] }
```

Testé sur 2 entreprises (172, 225), 9 programmes :
- **Latence** : 24,7 s au 1er appel (démarrage à froid), 0,7 s au suivant.
- `program_name` **null** sur les programmes non lancés, noms génériques ("default", "Executive",
  "Manager") : le rapprochement automatique par nom sera faible (§8).
- `coaching_type` **null** sur les programmes anciens (2024-2025) : traité comme `human`, à vérifier
  au premier refresh (users à 0 en human = essayer `ai`).
- `end_date` null sur les 9 : pas de date de fin par programme.
- `launched` = false : créé mais pas lancé. `is_archived` = true : jamais d'appel de métriques.
- Métriques d'un programme : `kpi-metrics?company_id=X&program_id=Y&coaching_type=<type>` (testé).
  Les **crédits restent au niveau entreprise** même filtrés.

### 3.3 `company/{company_id}/ratings` (satisfaction)

Accès constaté le 2026-12-11. Une entreprise par appel, 0,2 à 0,3 s.

```json
{ "avg_platform_rating": 4.77, "platform_rating_count": 1310,
  "avg_session_rating": 4.96, "session_rating_count": 1313,
  "avg_ai_rating": 4.5, "ai_rating_count": 2,
  "avg_session_rating_internal": 4.92, "session_rating_count_internal": 548,
  "avg_session_rating_external": 4.99, "session_rating_count_external": 765 }
```

Testé sur un gros compte :
- `start_date`/`end_date` **fonctionnent** (depuis le 01/09 : 106 notes au lieu de 1 310). Moyenne
  sans note = `null` avec un count à 0.
- `program_id` **ignoré** : satisfaction au niveau entreprise seulement.
- **Nommage inversé** (repris du front admin) : `_internal` = coachs Coachello, `_external` =
  coachs internes du client. Cohérent avec ce compte (une majorité de
  users chez des coachs du client, et plus de notes `_external` que `_internal`). Renommé dès la lecture
  (`coachello_coaches` / `client_coaches`).
- Seulement une moyenne et un nombre : ni distribution des notes, ni commentaires (§15).

## 4. Règles de dates

### 4.1 Conventions

- Fuseau **Europe/Paris**, jours entiers, dates envoyées en `YYYY-MM-DD`.
- Une fenêtre se termine à **J-1** (dernier jour complet) : un chiffre ne bouge pas dans la
  journée et se recalcule à l'identique.
- Inclusivité de `end_date` et fuseau côté API : à vérifier au build (fenêtre d'un seul jour
  comparée à deux fenêtres adjacentes, §16).
- Chaque valeur stockée garde `window_start`, `window_end` et `fetched_at` : tout chiffre affiché
  est reproductible (règle CLAUDE.md).

### 4.2 Ce que filtre la date, endpoint par endpoint

| Endpoint | Effet de `start_date`/`end_date` | Conséquence |
|---|---|---|
| `kpi-metrics`, champs actuels | **Cohorte d'inscription** : users inscrits dans la période (les statuts, eux, sont bornés aux sessions de la période) | "Last 30 days" = users inscrits ces 30 jours, jamais présenté comme de l'activité |
| `kpi-metrics`, nouveaux champs (à livrer) | **Sessions de la période** (selon le dev) | À vérifier : sur tous les users ou seulement la cohorte de la période ? D'ici là, l'activité se lit sans date ("depuis aujourd'hui") |
| `kpi-metrics`, crédits | Aucun (état du compte) | Toujours affichés "Current" |
| `ratings` | Notes de la période | Date de la note ou de la session : à vérifier |
| `programs` | Pas de filtre | |

### 4.3 Fenêtres standard

| Clé | Libellé produit | Bornes | Sert à |
|---|---|---|---|
| `all` | "All time" (notes) / "Current" (inscrits, crédits) | sans date | état actuel, historique |
| `d30` | "Last 30 days" | J-30 → J-1 | notes récentes, nouvelles inscriptions |
| `d90` | "Last 90 days" | J-90 → J-1 | satisfaction du score, inscriptions récentes |
| `d90_prev` | (non affichée) | J-180 → J-91 | tendance de la satisfaction |
| `contract` | "Contract to date" | début du contrat en cours → J-1 | consommation, inscriptions et notes du contrat |
| `cohort_mature` | "Mature cohort" | inscrits entre J-120 et J-31 | activation du score, délai avant 1re session |

### 4.4 Le contrat en cours

- **Début** : `contract_start_date` du deal HubSpot (propriété existante, à charger dans le contexte
  client), sinon date de closed won. Jamais une règle de durée (même principe que
  `resolveContractEnd` dans `lib/clients/lifecycle.ts`).
- **Fin** : `resolveContractEnd` actuel (HubSpot, puis échanges), complété par `contract_end_date`
  plateforme à sa livraison (ordre à trancher, §18). Écart > 30 jours entre deux sources =
  "Dates disagree" sur la fiche et dans le tableau qualité, jamais une pénalité.
- **Renouvellement** : quand un nouveau contrat démarre, la fenêtre `contract` repart de zéro ; le
  contrat précédent reste lisible dans l'historique des snapshots ("Previous contract: 87% of
  credits used").
- Sans date de début : pas de fenêtre `contract`, rythme de consommation `skipped` ("No contract
  start date in HubSpot").

### 4.5 La cohorte mûre (activation)

- Pourquoi : le `start_rate` sans date est dominé par les anciennes cohortes (84 % sur un client
  de longue date) et masque des nouveaux inscrits qui ne démarrent plus. À l'inverse, "Last 30
  days" mesure des users qui n'ont pas encore eu le temps de démarrer.
- Règle : activation du score = inscrits entre J-120 et J-31, chacun a eu au moins 30 jours pour
  démarrer. Moins de 10 inscrits dans la fenêtre : activation sans date, affichée "All-time (not
  enough recent enrollments)". Compte signé il y a moins de 31 jours : pas d'activation au score
  (en onboarding on suit les inscriptions).

### 4.6 Tendances

- Source : l'historique des snapshots (nuit pour l'entreprise, semaine pour programmes et fenêtres),
  comparaison à 28 jours.
- Une tendance n'apparaît qu'après 4 semaines de snapshots ("Trend available from Jan 8"), sauf la
  satisfaction (`d90` contre `d90_prev`, disponible dès le premier jour).
- Seuils d'affichage : flèche si écart ≥ 5 points (score, comme le Sheet), ≥ 5 points de % (taux),
  ≥ 0,2 (note).
- Vélocité des crédits : consommés sur 28 jours (diff des snapshots nocturnes). Un `credits_total`
  qui change = nouveau pack : la vélocité repart de ce jour.

### 4.7 Le filtre de dates dans l'UI

- **Pas de sélecteur libre en v1** : chaque changement déclencherait des appels live (budget promis
  au dev, limite de 26 s des fonctions Netlify). À la place, un sélecteur de **période
  pré-calculée** sur l'onglet Adoption, la carte Usage de la fiche et les tuiles de /clients :
  "Last 30 days · Last 90 days · Contract to date · All time".
- Chaque chiffre dit sa fenêtre et sa fraîcheur ("Last 90 days · updated Dec 8"). Un indicateur qui
  ne dépend pas de la période (crédits, inscrits actuels) reste affiché avec "Current" au lieu de
  changer en silence.
- Les indicateurs de cohorte disent "enrolled in period" : "12 users enrolled in the last 90 days,
  7 started".
- Option v2, seulement si le dev valide la charge : "Custom range" sur la fiche (1 entreprise, 2 à 3
  appels légers, cache 24 h, limité par utilisateur). Jamais sur /clients.

## 5. Thèmes et indicateurs

Découpage proposé par Juliette (commentaires du 2026-12-01 sur les maquettes), même idée en human
et en AI. Pour chaque thème : des indicateurs, un sous-score et des **déclencheurs d'alerte
visibles**, y compris ceux qu'on ne sait pas encore calculer (pour voir ce qui manque).

| Thème | Question | Human | AI |
|---|---|---|---|
| **Activation** | Les inscrits démarrent-ils ? | inscrits, démarrés, non démarrés après 30 j, délai avant 1re session | idem (1er scénario) |
| **Fidélisation** (libellé produit "Retention") | Reviennent-ils ? | actifs 30 j, en pause, arrêt après 1 session, sessions par user, drop-off par numéro de session | actifs 30 j, scénarios par user, drop-off par numéro de scénario, learning hours |
| **Satisfaction** | Sont-ils contents ? | note des sessions, coachs Coachello vs coachs du client, commentaires classés | note AI, commentaires classés |
| **Impact** | Ça change quelque chose ? | actions terminées, objectifs atteints | progression des skills |
| **Potentiel** (hors health) | Où grandir ? | conso en avance, crédits presque épuisés, inscrits vs effectif, deals CS ouverts | thèmes de l'AI builder (scénarios créés par les users) |

### 5.1 Formules

| Indicateur (libellé produit) | Formule | Fenêtre | Granularité | Fraîcheur | Dispo |
|---|---|---|---|---|---|
| Enrolled | `total_users`, human et AI séparés | Current | entreprise, programme | nuit / semaine | ✅ |
| Enrollment vs contracted | inscrits / `nb_coachees` du programme (ou `licences` en AI) | Current | programme | semaine | ✅ si le champ est renseigné |
| Started (activation) | `users_with_atleast_a_session / total_users` | cohorte mûre (score), All time (affichage) | entreprise ; programme sur All time | semaine / nuit | ✅ |
| Not started after 30 days | inscrits de la cohorte mûre sans session | cohorte mûre | entreprise | semaine | ✅ |
| Time to first session | `avg_days_to_first_session` (ignoré si < 0) | cohorte mûre | entreprise | semaine | ✅ |
| Started within 30 days of enrollment | `engagement_rate_30d` (l'ancien "actifs 30 j" du Sheet, renommé) | All time | entreprise | nuit | ✅ |
| Stopped after 1 session | `single_session_no_followup` / démarrés | All time | entreprise | nuit | ✅ (bug human/AI à lever) |
| Avg sessions per started user | `avg_sessions_per_started_user` | All time | entreprise, programme | nuit | ✅ |
| Paused users | `paused_count` (valeur absolue) | Current | entreprise | nuit | ✅ |
| Active last 30 / 60 days | `active_30d_count` / `total_users` | depuis aujourd'hui | entreprise, programme | nuit | à livrer |
| Last session | `last_session_at` | | entreprise, programme | nuit | à livrer |
| Sessions completed / upcoming / no-show | `sessions_completed`, `_ytd`, `sessions_upcoming`, `sessions_no_show` | All time, année, fenêtres | entreprise, programme | nuit / semaine | à livrer |
| Completion | `sessions_completed / sessions_allocated` | All time | entreprise, programme | nuit | à livrer |
| Booking rate | `users_with_booked_session / total_users` | Current | entreprise | nuit | à livrer |
| Drop-off by step | users arrêtés à la session N (human) ou au scénario N (AI) | All time | programme | semaine | nouvelle demande |
| Learning hours (AI) | heures passées en scénarios | fenêtres | entreprise, programme | semaine | nouvelle demande |
| Credits used | `credits_used / credits_total` | contrat (si `credits_total` = pack en cours, à vérifier) | entreprise | nuit | ✅ |
| Consumption pace | (utilisé / total) / (écoulé / durée du contrat) | contrat | entreprise | nuit | ✅ crédits, licences à livrer |
| Projected at contract end | utilisé + vélocité 28 j (sinon moyenne du contrat) × jours restants | contrat | entreprise | nuit | ✅ (vélocité après 4 semaines) |
| Credits expiry | `latest_credit_expiry_date` | | entreprise | nuit | à livrer |
| Session / platform / AI rating | moyenne et nombre de notes | d90 (score), d90_prev (tendance), All time | entreprise | semaine | ✅ |
| Rating by coach pool | `_internal` → Coachello, `_external` → coachs du client | idem | entreprise | semaine | ✅ |
| Rating comments by category | commentaires classés (produit, coach, bug, contenu) | d90 | entreprise | semaine | nouvelle demande |
| Actions completed / goals reached | | | programme | semaine | nouvelle demande |
| Skill progression (AI) | | | programme | semaine | nouvelle demande |
| AI builder themes | thèmes des scénarios créés par les users | d90 | entreprise | semaine | nouvelle demande |
| Breakdown by group / division / label | mêmes indicateurs filtrés par `group_id` / `label_ids` | comme l'indicateur | sous-entreprise | semaine | filtres ✅, liste des groupes et labels à demander |

### 5.2 Règles de calcul

- Taux toujours recalculés à partir des comptes, jamais une moyenne de taux (client relié à
  plusieurs entreprises, portefeuille, divisions).
- Human et AI affichés séparément, jamais additionnés (une même personne peut être dans les deux).
  Score sur les données human si le compte a un programme human, AI sinon.
- Valeurs impossibles (délai < 0, completed > started, conso > 100 %) affichées avec un signal,
  jamais corrigées en silence : conso > 100 % = "Over-consumed".
- Seuil d'échantillon : un taux ou une note ne compte dans un score ou une alerte qu'à partir de
  10 users (ou 10 notes), sinon `skipped` avec la raison.
- Satisfaction du compte : note des sessions sur `d90` si ≥ 10 notes, sinon note plateforme `d90`,
  sinon `skipped`. Compte 100 % AI : note AI.

## 6. Collecte : jobs et budget d'appels

### 6.1 Jobs

| Job | Quand | Appels | Charge |
|---|---|---|---|
| Snapshot nocturne | chaque nuit, 03:00 | 2 `kpi-metrics` complets (human, ai), sans date | ~40 s, le rythme accepté par le dev |
| Fenêtres de la nuit (ajout du 2026-12-21) | chaque nuit, à la suite | par client relié dont l'usage a bougé : `kpi-metrics` filtré sur `d30`, `d90`, `contract` | 3 à 6 appels légers par entreprise concernée ; **à annoncer au dev** |
| Fenêtres hebdo | lundi, 04:00 | par entreprise reliée : 1 `programs` ; 1 `kpi-metrics` par programme lancé non archivé ; `kpi-metrics` sur `cohort_mature`, `d30`, `d90`, `contract` (human, + ai si le compte a de l'AI) ; `ratings` sur `all`, `d30`, `d90`, `d90_prev`, `contract` | ~15 appels légers par entreprise, ~600 pour 40 entreprises, 5 à 10 min |
| Refresh d'un client | bouton admin sur la fiche | le lot hebdo pour 1 entreprise | 1 fois par heure et par client au plus |
| Passage initial | une fois, au lancement | `programs` sur les 126 entreprises | aide au mapping |

Le budget (14 appels lourds par semaine et ~600 légers le lundi) est envoyé au dev pour validation
avant la mise en route (§15).

### 6.2 Garde-fous

- Appels séquentiels, 300 ms entre deux, timeout 30 s, 1 retry sur timeout ou 5xx (le 1er appel
  `programs` peut prendre 25 s à froid).
- **Disjoncteur** : 3 échecs d'affilée, le job s'arrête, run marqué `partial`, DM à Arthur. Un 401 :
  aucun retry, DM immédiat (clé révoquée ou périmètre changé).
- **Plafond dur** par jour (800 appels) vérifié avant chaque appel : au-delà, refus et alerte. Il
  garantit l'engagement pris auprès du dev, même en cas de bug ou de boucle.
- **Journal** `platform_api_calls` (endpoint, paramètres sans la clé, statut, durée, run) : prouve
  le volume réel, alimente le tableau qualité.
- **Reprise** : upserts idempotents par (date, entreprise, programme, type, fenêtre). Un run
  interrompu (fonction background, 15 min max) reprend là où il s'est arrêté au passage suivant.
- **Clé** : env `PLATFORM_KPI_API_KEY` (+ `PLATFORM_API_BASE_URL`), jamais loggée, jamais envoyée au
  navigateur. Les écrans et les agents lisent la base, jamais l'API.
- **Run partiel** : chaque bloc garde son `fetched_at`. Si l'appel AI a échoué cette nuit, l'écran
  montre l'AI de la veille avec sa date, sans mélange silencieux.

### 6.3 Schéma

```
Netlify scheduled (nuit)    ──► platform-snapshot-background.mts  (2 kpi-metrics complets)
Netlify scheduled (lundi)   ──► platform-weekly-background.mts    (programs, fenêtres, ratings)
Bouton admin (fiche)        ──► même lot, 1 entreprise
                                   │  lib/platform/client.ts : plafond, journal, disjoncteur
                                   ▼
          Supabase : platform_snapshots · platform_programs · platform_runs · platform_api_calls
                                   │
          lib/platform/normalize.ts (renommages, sommes multi-entreprises)
          lib/clients/adoption.ts   (indicateurs, thèmes, fenêtres, tendances, alertes)
                                   ▼
   health.ts (sous-scores) · onglet Adoption · carte Usage · /clients · outil agent
```

## 7. Modèle de données (Supabase)

| Table | Contenu | Clé / contraintes |
|---|---|---|
| `platform_companies` | company_id, name, first_seen_at, last_seen_at, missing_since, excluded, excluded_reason | PK company_id |
| `client_platform_companies` | client_id, company_id, method (auto/manual), linked_by, linked_at | unique company_id : une entreprise = un seul client ; un client peut en avoir plusieurs |
| `platform_programs` | program_id, company_id, name, coaching_type, launched, start_date, end_date, is_archived, first_seen_at, last_seen_at | PK program_id |
| `platform_program_links` | program_id, client_id, client_program_id, method, linked_by, linked_at | PK program_id ; plusieurs programmes plateforme → un même `ClientProgram` (éditions) |
| `platform_snapshots` | snapshot_date, source (kpi/ratings), company_id, program_id (null = entreprise), coaching_type, window_key, window_start, window_end, payload jsonb, fetched_at, run_id | unique (snapshot_date, source, company_id, program_id, coaching_type, window_key) |
| `platform_runs` | run_id, kind (nightly/weekly/manual/initial), started_at, finished_at, status (ok/partial/failed), calls, errors | |
| `platform_api_calls` | run_id, endpoint, params, status, duration_ms, at | purge à 90 j |
| `client_health_adjustments` | client_id, program_id null, delta (−30..+30), reason (obligatoire), author, created_at, expires_at (90 j par défaut) | |
| `client_alerts` | client_id, program_id, kind, theme, severity, first_seen_at, last_seen_at, resolved_at, snoozed_until, payload | une alerte ouverte par (client, programme, kind) |

- Payload stocké **brut** (réponse API telle quelle) : une formule changée se recalcule sur
  l'historique sans rappeler l'API.
- Une table de liens remplace le `clients.platform_company_ids int[]` de la version précédente :
  unicité garantie, et on sait qui a relié quoi et quand.
- Rétention : snapshots nocturnes gardés 180 jours puis un par semaine (le lundi), hebdo gardés
  indéfiniment. Volume : ~250 lignes par nuit.

## 8. Mapping entreprises et programmes

**Entreprises**
- Pré-remplissage avec `lib/fuzzy-match.ts` (`normalizeCompany`, `pickBestFuzzy`) entre noms
  plateforme et noms HubSpot des clients, proposé au-delà de 0,9 et toujours validé par un humain.
- Écran admin "Platform accounts" (modal calqué sur `billing-link-modal.tsx`) : les 126 entreprises
  avec leur statut (Linked, Suggested, Not a client, Test) et de quoi les reconnaître (users,
  crédits, programmes).
- Entreprise plateforme avec de l'usage mais sans client HQ = signal (fiche client manquante ?)
  dans le tableau qualité.
- Plusieurs entreprises pour un client (un compte et son pilote) : comptes additionnés, taux
  recalculés sur les sommes, notes pondérées par leur nombre.

**Programmes**
- Pré-rempli quand l'entreprise a un seul programme lancé et le client un seul `ClientProgram` non
  arrêté ; sinon choix manuel dans le panneau Program scope (nom plateforme et date de lancement
  affichés pour reconnaître).
- Plusieurs programmes plateforme → un même `ClientProgram` (éditions successives, cf. Program
  scope v2) : chiffres additionnés comme ci-dessus.
- `ClientProgram` fusionné ou supprimé (`lib/clients/programs.ts` fusionne les doublons) : le lien
  orphelin s'affiche "Unmapped (program removed)", jamais perdu en silence.
- Programmes non lancés et archivés : listés, jamais reliés automatiquement, aucun appel.
- Incohérences signalées : programme "Live" dans HQ mais archivé ou non lancé sur la plateforme ;
  programme lancé sur la plateforme sans `ClientProgram`.

## 9. Qualité des données

- **Entreprise disparue** = absente de 2 snapshots nocturnes **réussis** d'affilée (un run en
  échec ne compte pas) : "Expired on platform" + alerte. Réapparition = levée.
- **Comptes de test** : `excluded` dans `platform_companies`, en plus de la liste du dev.
- **Tableau admin "Platform data"** : dernier run (statut, appels vs plafond), entreprises non
  reliées avec usage, programmes non reliés, dates de contrat en désaccord, anomalies (délai
  négatif, onboarding completed > started, conso > 100 %, `single_session_no_followup` identique
  human/AI), entreprises disparues.
- **Règle de fiabilité** (CLAUDE.md) : API en échec, client non relié ou donnée trop ancienne =
  état explicite ("Platform data unavailable since Dec 9"), jamais un 0. Dans le health : `skipped`
  + `data_gaps`, aucune pénalité.
- Donnée de plus de 3 jours (nuit) ou 10 jours (semaine) : bandeau "Stale".

## 10. Health score

**Pourquoi changer la mécanique.** Le health actuel (`lib/clients/health.ts`) additionne des points
à une base de 50 ; la relation seule va de −80 à +60. Ajouter l'usage en points saturerait le
score à 0 ou 100. Proposition : des sous-scores sur 100, mélangés.

- **Relationship** (0-100) = le score actuel, inchangé.
- **Activation, Retention, Satisfaction, Impact** (0-100 chacun) = moyenne pondérée de composantes
  notées contre une cible (logique du Sheet, que les CSM connaissent), composante sans donnée
  ignorée et poids redistribué.
- **Health** = 40 % Relationship + 40 % Usage + 20 % Satisfaction (décision du 2026-12-11 ; Usage =
  moyenne d'Activation et Retention ; Impact retiré tant qu'il n'existe pas). Pilier sans donnée :
  poids redistribué, raison gardée dans le pilier. Client non relié : Health = Relationship.
  Un thème n'est noté que si ses mesures disponibles couvrent au moins 30 % de son poids.
  Ajustement CSM ±30 : **pas construit** (décision ouverte n° 3).
- Libellés inchangés : green ≥ 70, yellow 40-69, red < 40.

| Pilier | Composante | Mesure | Fenêtre | Note 0-100 | Phases | Dispo |
|---|---|---|---|---|---|---|
| Activation | Started | `start_rate` | cohorte mûre | min(1, x / 80 %) | onboarding, running | ✅ |
| Activation | Enrollment vs contracted | inscrits / `nb_coachees` | Current | min(1, x / 80 %) | onboarding | ✅ si renseigné |
| Activation | Time to first session | délai moyen | cohorte mûre | 100 si ≤ 14 j, 0 à 45 j | onboarding, running | ✅ |
| Retention | Active last 30 days | actifs / inscrits | depuis aujourd'hui | min(1, x / 50 %) | running, renewal | à livrer |
| Retention | Completion | completed / allocated | All time | min(1, x / 60 %) | running, renewal | à livrer |
| Retention | Consumption pace | rythme | contrat | 100 si ≥ 0,9, 0 à 0,5 | running, renewal, après 25 % du contrat | ✅ crédits |
| Retention | Stopped after 1 session | part des démarrés | All time | 100 si ≤ 5 %, 0 à 30 % | toutes | ✅ |
| Satisfaction | Session rating | moyenne | d90, ≥ 10 notes | (x − 3,0) / 1,5 | toutes | ✅ |
| Impact | Goals reached / skill progression | | | à définir | toutes | nouvelle demande |

- Phase 0, avant les nouveaux champs : Retention ne repose que sur le rythme de consommation et les
  arrêts après 1 session. La satisfaction tourne autour de 4,8-5,0 chez beaucoup de clients et
  tirerait le score vers le haut : poids à caler en shadow.
- **Par programme** : même formule sur les données du programme (activation All time, puis activité
  et complétion à la livraison) ; satisfaction et crédits restent au niveau entreprise. Le score du
  **compte** se calcule sur les données entreprise, pas en agrégeant les programmes : simple,
  cohérent, et ça tranche l'ancienne question "pire programme ou moyenne ARR". Les scores
  programme servent au détail et aux alertes.
- "How is this computed?" montre chaque pilier, chaque composante avec sa valeur, sa fenêtre, sa
  cible, sa contribution et sa date.
- **Mode shadow** : réglage admin `platform_adoption` (off | shadow | on) dans Settings. Shadow =
  collecte et calcul, onglet Adoption visible des admins, Health inchangé, comparaison côte à côte
  "Relationship only / new health" pour caler les poids. On = nouveau Health pour tous.

**Potentiel** (hors health, demandé par Juliette) : score 0-100 de la marge de développement, pour
la carte Health × Potential et le tri. Construit le 2026-12-11 (proposition, à valider avec
Juliette) : points gagnés / points des signaux mesurables (2 au moins). Consommation en avance 40
(90 % des crédits ou projection > 100 % ; 25 en avance ; 10 au rythme), inscrits vs effectif HubSpot
35 (sous 2 % ; 20 sous 10 % ; 8 sous 30 %), deal d'expansion ouvert en Prospection ou Sales 25
(**remplacé le 2026-12-21 par la satisfaction, 15** ; nouveaux inscrits sur 90 jours si les crédits
ne sont pas comparables ; cf. `health-score.md` §6). Thèmes de l'AI
builder à venir. High ≥ 60, Medium 30-59, Low < 30.

## 11. Alertes et priorité

Chaque alerte appartient à un thème et affiche son critère, même non déclenché : le CSM voit ce qui
est surveillé et ce qui manque (remarque de Juliette).

| Thème | Alerte | Condition | Fenêtre | Dispo |
|---|---|---|---|---|
| Activation | Low activation | Started < 60 % (≥ 10 inscrits) | cohorte mûre | ✅ |
| Activation | Not started after 30 days | > 20 % des inscrits de la cohorte mûre | cohorte mûre | ✅ |
| Activation | Slow start | délai moyen avant 1re session > 21 j | cohorte mûre | ✅ |
| Retention | Low recent activity | actifs 30 j < 25 % | depuis aujourd'hui | à livrer |
| Retention | No session for 21 days | `last_session_at` > 21 j sur un programme Live | | à livrer |
| Retention | Paused users rising | +20 % de users en pause en 28 jours | snapshots | ✅ |
| Retention | Early drop-off | > 40 % arrêtés avant la session 3 (ou le scénario 3) | All time | nouvelle demande |
| Retention | Under-consumption | rythme < 0,8, après 25 % du contrat | contrat | ✅ |
| Satisfaction | Low rating | note des sessions < 4,3 (≥ 10 notes) | d90 | ✅ |
| Satisfaction | Rating drop | −0,3 ou plus vs les 90 jours précédents | d90 vs d90_prev | ✅ |
| Satisfaction | Negative comments | commentaires négatifs classés | d90 | nouvelle demande |
| Impact | No skill progress | pas de progression après N scénarios | | nouvelle demande |
| Contrat | Renewal soon | fin de contrat < 90 j | | ✅ |
| Contrat | Credits expiring unused | expiration < 60 j avec > 20 % restants | | à livrer |
| Potentiel | Upsell signal | crédits ≥ 90 % ou projection > 100 % avant la fin | contrat | ✅ |
| Potentiel | AI builder demand | beaucoup de scénarios créés sur un même thème | d90 | nouvelle demande |
| Relation | No contact | > 45 j (existe déjà) | | ✅ |
| Données | Expired on platform | disparue de 2 snapshots réussis | | ✅ |
| Par division / label | Low usage in a division | une division ou un label sous le seuil d'activation ou d'activité | comme l'alerte | liste des groupes à demander |

- Cycle de vie dans `client_alerts` : ouverte, résolue, "New" pendant 7 jours. **Snooze** au choix :
  2 jours, 1 semaine ou 2 semaines (remarque de Juliette), avec l'auteur et la date de reprise.
- Affichage : points de vigilance de la fiche (les alertes ouvertes, rien d'autre), onglet Adoption
  (tous les critères par thème), pastille sur /clients. Digest Slack hebdo CSM en option (phase 3),
  avec seulement les nouvelles et les résolues.
- **Priorité** (repris du Sheet) : (100 − Health) + 15 par alerte ouverte (3 au plus) + 20 si
  renouvellement < 90 j + 20 si risque IA sur un programme + jusqu'à 20 selon l'ARR (ARR / ARR max
  du portefeuille × 20). Tri "Priority" sur /clients.
- Risque churn (affichage) : élevé si Health < 40, ou < 70 avec renouvellement < 90 j.

## 12. UI

Maquettes : artifact "Clients - Adoption mockups". Validé par Arthur le 2026-11-30, remarques de
Juliette le 2026-12-01, version consolidée sur la page "Validated v2" de l'artifact, prototype
navigable sur la page "Prototype".

- **/clients** : la liste A1 devient la vue principale, avec un sélecteur List · Map · Dashboard.
  Une ligne par compte, petite flèche qui déplie ses programmes avec leur prochaine étape. Pas de
  colonne Adoption (le health suffit sur la liste, le détail est dans la fiche), colonne Potential.
  Pas de tuile "Accounts" (les vues par défaut sont déjà filtrées).
- **Map** : Health × Potential (remarque de Juliette), taille des bulles = ARR.
- **Dashboard** : vue programmes, 1 ligne = 1 programme tous clients confondus, priorités de la
  semaine.
- **Fiche, Key insights** : health avec ses piliers (Relationship, Activation, Retention,
  Satisfaction, Impact), pas de pastilles de drivers sous les piliers (elles concurrencent les
  points de vigilance, les drivers vont dans "How is this computed?"), carte Usage avec le
  sélecteur de période, graphique de facturation par année gardé.
- **Fiche, onglet Adoption** : filtres type, programme, groupe ou division (selon le paramétrage du
  client), label, période ; un bloc par thème avec ses indicateurs et ses critères d'alerte ;
  drop-off par étape ; découpage par division ou label ; potentiel AI builder ; tableau des
  programmes. Les blocs sans donnée plateforme restent visibles avec "Needs platform data".
- **Knowledge › Program scope** : l'usage sur chaque carte programme (validé).
- Pas de rouge pour ce qui n'est pas une alerte : les badges "New" et les liens restent neutres
  (remarque de Juliette).
- Libellés produit en anglais (CLAUDE.md), vocabulaire HubSpot conservé.

## 13. Agents et CoachelloAI (obligatoire, même chantier)

- Outil `get_client_adoption` dans `lib/chat/tools/` (module ajouté **en fin** de `MODULES` dans
  `registry.ts`) : par client, et en mode portefeuille pour les admins (tous les clients reliés,
  triés par priorité). Paramètre `period` (mêmes fenêtres que l'écran). Rend pour chaque indicateur
  la valeur, les comptes, la fenêtre (début, fin), la date et la source ; les piliers et leurs
  composantes ; les programmes ; les alertes ouvertes et les critères non calculables. Même lib et
  mêmes chiffres que l'écran, règle `viewer.ts`. Ne rappelle jamais l'API plateforme.
- Branché dans `MODULES_BY_SOURCE` (`lib/agents/tools.ts`), source décrite dans
  `lib/agents/sources.ts` : ce que ça couvre (usage par entreprise en snapshot quotidien, par
  programme et satisfaction en snapshot hebdo) et ce que ça ne couvre pas (crédits et satisfaction
  par programme, split role-play / AI coach, impact, commentaires).
- Libellé dans `lib/chat/tool-labels.ts`, doc dans le README. Le serveur MCP le reprend tout seul.

## 14. Colonne par colonne : d'où viendra la donnée

✅ disponible · 🔜 annoncé par le dev · ⚠ partiel ou approximatif · ❌ refusé ou absent

| Bloc Sheet | Colonne | Source cible | État |
|---|---|---|---|
| Identification | Compte | `clients` (HubSpot) | ✅ |
| | Programme | `clients.programs` + programmes plateforme reliés (§8) | ✅ (mapping à construire) |
| | Secteur / Industrie | HubSpot company `industry` | ✅ |
| | Contexte / notes | Fiche client (résumé, notes) | ✅ |
| | Statut | Kanban programme + phase du compte + risque IA | ✅ (vocabulaire différent, §18) |
| | Date lancement / ancienneté | `start_date` du programme plateforme, sinon `programs.start_date` et kickoff | ✅ |
| Contrat | Modèle de facturation | `subscription_method` (entreprise) | ✅ |
| | Licences achetées | Refusé dans l'API ; `programs.licences` (IA), deal HubSpot | ⚠ |
| | Crédits achetés | `credits_total` (entreprise, humain) | ✅ entreprise, ❌ par programme |
| | Valeur contrat / durée / ARR | Deal HubSpot + "Billed" du sheet revenue (déjà sur /clients) | ✅ |
| | New / Renew | Field `relation_commerciale` | ✅ |
| | Date renouvellement | HubSpot, puis `contract_end_date` plateforme | ✅ HubSpot, 🔜 plateforme |
| | Expiration des crédits | `latest_credit_expiry_date` | 🔜 |
| Adoption | Nb utilisateurs | `total_users` ; par programme via `program_id` | ✅ |
| | Nb activés / taux d'activation | `users_with_atleast_a_session` / `start_rate`, cohorte mûre | ✅ |
| | % actifs 30 j / 60 j (vrai sens) | `active_30d_count`, `active_60d_count`, `last_session_at` | 🔜 |
| | Users avec session bookée | `users_with_booked_session` | 🔜 |
| | Sessions réalisées (total, année) | `sessions_completed`, `sessions_completed_ytd` | 🔜 |
| | Sessions à venir / no-show | `sessions_upcoming`, `sessions_no_show` | 🔜 |
| | Taux de complétion | `sessions_completed` / `sessions_allocated` | 🔜 |
| | Crédits consommés / restants / % | API (entreprise, humain) | ✅ |
| | Usage AI / Role-play | `coaching_type=ai` (entreprise) ; split par module refusé | ✅ global, ❌ par module |
| Satisfaction | CSAT plateforme / session / AI, par pool de coachs | Endpoint `ratings` (§3.3) | ✅ entreprise, ❌ par programme |
| Santé | Health score, niveau, tendance | Sous-scores (§10) | à construire |
| | Ajustement CSM ± | Override daté, raison, expiration | à construire |
| Engagement CSM | Dernier contact / jours sans contact | Déjà calculé (HubSpot + Claap) | ✅ |
| | Prochaine réunion | Meetings HubSpot planifiés | ⚠ |
| | Fréquence QBR | Cadence par tier (Notion + RAG, volontairement pas codée) | ⚠ |
| | Upsell potentiel | Deals ouverts du pipeline Customer Success + score Potentiel | ✅ |
| Alertes & actions | Alertes auto, score priorité | §11 | à construire |
| | Signal CSM, prochaine action, échéance | Next actions de la fiche | ✅ |
| | Date MAJ données | Date du snapshot | ✅ |
| Labels programme | Type de coaching, population, nb coachés, langues, cohortes, nb séances, durée, tripartite, coach interne | Fields de `clients.programs` | ✅ |
| | Portée géo, format individuel/collectif, kick-off + type, communication, webinar HR, SIRH, dev spécifique, mode de vente | Absents (une partie relève de la checklist onboarding du compte) | à arbitrer avec les CSM |

## 15. Le dev plateforme : réponses et demandes

**Accepté le 2026-11-25, ajouté à `kpi-metrics`** (toujours absent le 2026-12-11 : la réponse
filtrée sur une entreprise ne contient que les 25 champs historiques)
- `contract_end_date`, `latest_credit_expiry_date`
- `active_30d_count`, `active_60d_count`, `last_session_at` : comptés depuis aujourd'hui, ou sur
  `start_date`/`end_date` si fournis
- `sessions_allocated`, `sessions_completed`, `sessions_completed_ytd`, `sessions_upcoming`,
  `sessions_no_show`, `users_with_booked_session`

**Refusé** (raison : temps de réponse de l'endpoint, qui alimente aussi la page KPI de l'admin)

| Demande | Raison du dev | Alternative chez nous |
|---|---|---|
| `expired` | Les expirées sont déjà exclues de l'appel complet | Disparition sur 2 snapshots réussis (§9) |
| `is_test` | Liste interne périmée, en cours de mise à jour | Liste d'exclusion de secours |
| `licenses_purchased` | Calcul entreprise par entreprise selon le type d'abonnement | `sessions_allocated` comme dénominateur ; licences depuis HubSpot ou `programs.licences` |
| Ratings dans `kpi-metrics` | Calcul entreprise par entreprise | Endpoint `ratings` ouvert à la clé (§3.3) |
| Tableau `programs` | Recalculer chaque métrique par programme | Liste des programmes ouverte le 2026-11-27 (§3.2) |
| Split AI par module (role-play / AI coach) | Calculs séparés par module | Aucune pour l'instant |
| `coaching_type=all` | Deux fois plus long, risque de timeout | 2 appels |

**Questions à poser** (bloquantes pour le build)
1. Date de livraison des nouveaux champs.
2. Avec `start_date`/`end_date`, les nouveaux champs d'activité portent-ils sur tous les users ou
   seulement sur la cohorte inscrite dans la période ?
3. `end_date` inclusive ? Dates en UTC ou heure de Paris ?
4. `credits_total` : pack en cours ou cumul depuis le début ? Remis à zéro au renouvellement ?
5. Filtre de dates de `ratings` : date de la note ou date de la session ?
6. `coaching_type` null sur un programme = human ?
7. Validation du budget d'appels (§6.1).

**Nouvelles demandes** (issues des remarques de Juliette, par ordre de valeur)
1. **Liste des groupes / divisions et des labels** par entreprise (comme `programs`) : le filtre
   `group_id` / `label_ids` existe déjà dans `kpi-metrics`, il manque la liste pour l'utiliser.
   Préciser comment la "division" se rattache aux groupes (certains clients sont paramétrés en
   groupes, d'autres en divisions).
2. **Drop-off par étape** : nombre de users arrêtés à la session N (human, selon le nombre de
   sessions prévues) et au scénario N (AI).
3. **Distribution des notes et commentaires** par entreprise (au moins le nombre de notes ≤ 2 et le
   texte des commentaires, qu'on classe chez nous par catégorie).
4. **Learning hours** AI par entreprise et par programme.
5. **Impact** : actions terminées et objectifs atteints (human), progression des skills (AI).
6. **Thèmes de l'AI builder** : thèmes des scénarios créés par les users, pour détecter une demande
   (piste de programme dédié).

Option de dernier recours pour tout ce qui précède : un accès lecture à la DB plateforme.

## 16. Phases et mise en production

**Phase 0, faisable tout de suite**
- Env `PLATFORM_KPI_API_KEY`, tables §7, client API avec plafond, journal et disjoncteur.
- Snapshot nocturne + lot hebdo (fenêtres entreprise et ratings).
- Mapping entreprise ↔ client, écran "Platform accounts", tableau "Platform data".
- Piliers Activation, Retention (rythme de conso, arrêts après 1 session) et Satisfaction en
  shadow ; ajustement CSM.
- Onglet Adoption (thèmes, critères, période), carte Usage, colonne Potential et pastilles sur
  /clients.
- Alertes disponibles (§11), snooze, détection des entreprises expirées.
- Outil agent `get_client_adoption`.
- Corriger l'interprétation de "actifs 30 j" auprès des CSM.
- Rappels Slack des fiches non validées (§17) : indépendants de l'API plateforme, livrables en
  premier.

**Phase 1, programmes** (débloquée le 2026-11-27, après le mapping entreprise)
- `platform_programs`, mapping programme (pré-rempli si un seul programme lancé, sinon manuel).
- Métriques et score par programme, dépliant par programme sur /clients, usage sur les cartes
  Program scope, Dashboard (1 ligne = 1 programme).
- Contrôle sur les 3 comptes en écart (Sheet vs API, §2).

**Phase 2, dès la livraison des nouveaux champs**
- Activité récente réelle, last session, booking, complétion, sessions réalisées / à venir /
  no-show, fin de contrat et expiration des crédits plateforme, rythme pour les comptes en licence.
- Retention complète, alertes correspondantes.

**Phase 3, bascule et arrêt du Sheet**
- `platform_adoption` = on après calage des poids en shadow.
- 2 à 4 semaines en parallèle avec les CSM, comparaison compte par compte, puis arrêt du Sheet.
- Option : digest Slack hebdo CSM.
- Les nouvelles demandes (§15) s'ajoutent au fil des livraisons : chaque bloc "Needs platform data"
  s'allume sans refonte.

**Validation avant le passage à on**
- Rapprochement avec le Sheet sur les 26 comptes (activation, crédits, satisfaction) et avec la
  page KPI de l'admin sur 5 comptes (même API, mêmes chiffres attendus).
- Test d'inclusivité des dates (§4.1).
- Script `scripts/platform-adoption-check.mts` (calque de `scripts/test-switch.mts`) : passage à
  blanc sur 3 entreprises, affiche indicateurs, fenêtres et appels faits, sans rien écrire.
- Notifications en mode test (détournées vers Arthur) jusqu'à la bascule.

## 17. Rappels Slack : fiches non validées

**But** : une fiche bloquée en validation bloque tout le reste (pas d'enrichissement, pas de
health, pas de handover, AM et CS sans contexte). Aujourd'hui l'AE reçoit un seul DM au départ,
puis plus rien. On ajoute des relances qui montent en ton et en visibilité : gentilles au début,
agressives ensuite. Indépendant de l'API plateforme, livrable tout de suite.

**Ce qui déclenche une relance** (états qui existent déjà dans `clients`)

| Blocage | Condition | Responsable | Départ du compteur |
|---|---|---|---|
| Meetings à confirmer | `enrichment_status = 'awaiting_meetings'` | AE owner | `meeting_confirmation_requested_at` (1er DM de `notify-confirm-meetings.ts`) |
| Fiche à valider (handover) | `enrichment_status = 'done'` et `am_cs_notified_at` vide : champs requis, AM et CS à assigner puis notifier | AE owner | `owner_notified_at` (DM "fiche enrichie" de `notify-owner.ts`) |
| AM ou CS manquant après handover | `am_email` ou `cs_email` vide alors que `am_cs_notified_at` est rempli | AE owner (cf. §18) | 1re détection par le cron |

**Paliers** (jours ouvrés, 9h30 heure de Paris ; une relance s'arrête dès que le blocage est levé)

| Palier | Quand | Canal | Ton |
|---|---|---|---|
| 0 | J0 | DM à l'AE (existe déjà) | Information |
| 1 | J+2 | DM à l'AE | Gentil |
| 2 | J+4 | DM à l'AE | Direct : ce qui est bloqué et pourquoi |
| 3 | J+7 | DM groupé AE + manager | Ferme, manager en copie |
| 4 | J+10, puis chaque jour ouvré | Canal d'équipe, AE mentionné | Agressif : public, compteur de jours |

Exemples de messages (en anglais, comme tout ce que l'app envoie) :
- Palier 1 : "Hey {first name} 👋 Quick nudge: *{Account}* is waiting for you on CoachelloHQ.
  3 Claap meetings to confirm, it takes 2 minutes. {link}"
- Palier 2 : "{first name}, *{Account}* has been waiting for 4 days. Until the meetings are
  confirmed, nothing is analyzed: no account context, no health score, no handover. {link}"
- Palier 3 : "*{Account}* is still not validated after 7 days. {AM} and {CS} are waiting for the
  handover to start the account. {first name}, can you sort it out today? cc {manager}"
- Palier 4 : "🚨 *{Account}* has been blocked for 10 business days. Owner: @{AE}. The CS team
  cannot start this account until the handover is done. {link}", puis chaque jour : "Day 11.
  *{Account}* is still blocked, @{AE}."
- Blocage levé après une relance : "Thanks {first name}, *{Account}* is unblocked ✅" (une fois).

"Agressif" veut dire plus direct et plus visible, jamais insultant : l'escalade passe par le
manager puis par le canal, pas par le vocabulaire.

**Garde-fous**
- Un seul message par personne et par jour : les fiches en retard d'un même AE sont regroupées
  dans un DM, au palier le plus haut atteint.
- Jours ouvrés uniquement, jamais le week-end.
- Pause sur la fiche ("Pause reminders until…", avec une raison) pour un congé ou un blocage
  côté client.
- Mode test via `CLIENTS_OWNER_NOTIFY_MODE`, comme les autres DM clients (tout est détourné vers
  Arthur), avant le passage en prod.
- Chaque relance est journalisée (destinataire, palier, date) : c'est ce qui fixe le palier
  suivant, et ce que lit l'outil agent.
- Pas de bouton dans Slack en v1 (l'app n'a pas d'endpoint d'interactions) : un lien vers la fiche,
  la pause se règle sur la fiche.

**Technique**
- Table `client_reminders` (client_id, kind `meetings | handover | assignees`, started_at, level,
  last_sent_at, paused_until, pause_reason, resolved_at).
- Fonction planifiée Netlify quotidienne qui appelle une route `/api/clients/reminders` (calque de
  `lead-orphan-alerts`), destinataires résolus avec `lib/slack/lookup.ts`.
- Manager du palier 3 et canal du palier 4 en configuration (env ou réglage admin).
- UI : la pastille de statut de /clients affiche le retard ("To validate · day 6") ; la fiche
  affiche le dernier palier envoyé et le bouton de pause.
- Agents : le retard et le palier exposés par l'outil clients existant (`lib/chat/tools/clients.ts`
  signale déjà les meetings à confirmer), description de la source et README mis à jour (CLAUDE.md).

## 18. Décisions ouvertes

1. **Statuts** : Sheet (Actif, Onboarding, À risque, Renouvellement, En cadrage, Churné) vs kanban
   (Not started, Set up, POC, Live, Turned off) + phase + risque. Reco : garder kanban + phase,
   pas de 3e taxonomie ; "À risque" = risque IA ou health rouge, "Churné" = Turned off ou entreprise
   disparue de l'API.
2. ~~Poids des piliers~~ : **tranché le 2026-12-11**, 40 / 40 / 20 (Relationship / Usage /
   Satisfaction), Impact retiré.
3. **Ajustement CSM ±30** : reco le garder, avec raison obligatoire et expiration à 90 jours (le
   défaut du Sheet : un ajustement qui reste pour toujours).
4. **Score Potentiel** : construit avec la proposition du §10 (40 / 35 / 25), à valider avec
   Juliette et les CSM.
5. **Ordre des sources de fin de contrat** : HubSpot puis plateforme (reco, cohérent avec la règle
   actuelle) ou plateforme d'abord (c'est elle qui fait expirer les crédits).
6. **"Custom range"** sur la fiche (v2) : seulement si le dev valide la charge.
7. ~~Libellé de la fidélisation~~ : "Retention", dans l'onglet **Usage** (nom retenu par Arthur
   le 2026-12-11 à la place d'"Adoption").
8. Labels programme absents de `clients.programs` : lesquels ajouter (à valider avec Juliette, qui
   a déjà fait retirer certains champs le 2026-10-26).
9. Fréquence QBR par tier : rester dans Notion ou la coder pour une alerte "QBR en retard".
10. Rappels, palier 3 : quel manager en copie pour chaque AE (Head of Sales, Arthur, un admin) ?
11. Rappels, palier 4 : quel canal, et assume-t-on le public ? Alternative moins dure : manager +
    Arthur seulement, sans canal.
12. Rappels : délais 2 / 4 / 7 / 10 jours ouvrés à valider. AM ou CS manquant après handover :
    relancer l'AE ou le responsable CS ?
