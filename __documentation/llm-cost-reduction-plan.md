# Plan : réduire le coût IA du refresh des fiches clients et du Sales Coach

> Demande d'Arthur du 2026-12-11 : "faisons un plan sur comment réduire ces 80 et 30 $". Statut :
> **plan**, rien n'est construit. Chiffres mesurés sur `usage_logs` (30 jours au 11/12, prix de
> `lib/usage/pricing.ts`), derniers rapports de refresh des fiches (lundi 07/12) et contexte rendu
> sur 3 comptes.


> **Fait le 2026-12-11** (décisions d'Arthur : go L1 + L2 + L3, filet = relecture trimestrielle,
> emails sortants et notes internes ne déclenchent plus rien = L4, S1 accepté avec un récap un peu
> plus tard) : refresh incrémental (`lib/clients/refresh-delta.ts`, réglage `client_refresh_mode`,
> migration `clients_incremental_refresh.sql` à appliquer), brief et suggestions seulement s'il y a
> lieu, déclencheur strict, transcript partagé dans le Sales Coach (`lib/sales-coach/shared-prompt.ts`,
> réglage `sales_coach_shared_cache`). Bancs : `scripts/test-incremental-refresh.mts` (compte calme :
> 0,05 $ au lieu de 0,28 $ sans réécriture, compte actif : 0,07 $ au lieu de 0,25 $, vraies nouveautés captées ;
> défaut trouvé et corrigé : le modèle laissait tomber des éléments des listes, garde-fou en code) et
> `scripts/test-shared-cache.mts` (cache lu à 100 % par le récap et les faits ; gain réel ~17 % de
> l'entrée du meeting, ~3 $ / mois, et non 8 à 9 $ : l'écriture du cache coûte 1,25 x).

## En bref

- **Refresh des fiches : 81 $ / 30 jours**, quatre appels qui relisent tout le compte (~100 000
  tokens chacun) chaque lundi pour 33 fiches sur 42, quoi qu'il y ait de nouveau. Et chaque
  relecture **réécrit 12 à 20 champs à l'identique en d'autres mots** (paraphrases, français et
  anglais qui alternent), ce qui relance aussi le coach brief à chaque fois.
- **Arrivée d'un meeting dans le Sales Coach : 24 $ mesurés, ~30 $ / mois au rythme actuel** (analyse
  et recap passés sur Sonnet 5.5 le 04/12), le transcript étant envoyé à 3 appels Sonnet en
  parallèle.
- Recommandation : (1) tout de suite, ne relancer le coach brief et les suggestions HubSpot que
  quand c'est utile (~15 $ / mois, risque faible) ; (2) **refresh incrémental** : la fiche actuelle
  plus les seules nouveautés, au lieu de tout le compte (~55 $ / mois de plus, risque moyen, et fin
  des réécritures) ; (3) Sales Coach : partager le transcript par le cache de prompt entre ses
  appels (~8 $ / mois, sans toucher aux prompts).
- Cible : **~111 $ → ~40 $ par mois** sur ces deux postes.

## 1. Ce qui coûte (mesuré)

### 1.1 Refresh des fiches clients (cron du lundi + bouton Refresh)

| Appel | Modèle | Appels / 30 j | Tokens lus / appel | Tokens écrits / appel | Coût / 30 j |
|---|---|---|---|---|---|
| Programmes (`clients_programs`) | Sonnet 5.5 | 132 | 100 400 | 3 140 | 30,70 $ |
| Fields (`clients_refresh_fields`) | Sonnet 5.5 | 128 | 99 800 | 3 970 | 30,60 $ |
| Suggestions HubSpot (`clients_hubspot_suggestions`) | Haiku 4.5 | 132 | 69 900 | 1 460 | 10,20 $ |
| Coach brief (`clients_coach_brief`) | Haiku 4.5 | 132 | 70 000 | 880 | 9,80 $ |
| **Total des 4 appels** | | | | | **81,30 $** |
| Pour mémoire : Next actions (`clients_insights`) | Sonnet 5.5 | 164 | 8 700 | 980 | 4,50 $ |
| Pour mémoire : ton, résumé du score | Haiku 4.5 | 287 | | | 0,60 $ |

Constats :
- **Tout se passe le lundi** (128 appels sur 132) : 42 fiches rafraîchies, 33 relisent tout le
  compte, 9 n'ont rien de nouveau. Déclencheurs du 07/12 : 5 fiches avec un nouveau meeting Claap,
  20 avec des messages Slack, 13 avec seulement de l'activité HubSpot (1 à 9 éléments, souvent des
  emails sortants ou des appels).
- **Le contexte envoyé est toujours le même gros bloc** (`renderClientContextForPrompt`) : environ
  220 000 caractères sur les 3 comptes mesurés, moitié activité HubSpot (plafond de 100 000
  caractères, emails entrants et sortants confondus), moitié transcripts (plafond de 120 000).
  Les quatre appels le reçoivent en entier, même si la seule nouveauté est un email de deux lignes.
- **Les relectures réécrivent sans rien apprendre** : chaque fiche relue a 12 à 20 champs et 3 à
  19 attributs de programme "changés", en réalité reformulés. Exemples du 07/12 : un prix
  "1680 EUR" devient "1,680 EUR", "Accounting team" devient "Équipe comptable". La fusion (`merge-fields.ts`) compte toute différence de texte comme
  un changement : le "What's new" de la fiche est du bruit, et le coach brief, relancé dès qu'un
  champ sensible "change", l'a été sur **33 fiches sur 33**.
- **Le cache de prompt d'Anthropic n'est pas utilisé ici** (il l'est dans le chat, les agents, le
  scoring des deals et le prospecting). En l'état il ne servirait à rien : les quatre appels
  partent en parallèle, avec des outils et des prompts système différents (le préfixe commun
  commence donc trop tard), et le cache ne vit que 5 minutes (1 heure au plus), pas d'une semaine
  à l'autre.

### 1.2 Arrivée d'un meeting dans le Sales Coach

| Appel | Modèle | Appels / 30 j | Tokens lus / appel | Coût mesuré | Coût projeté (Sonnet depuis le 04/12) |
|---|---|---|---|---|---|
| Analyse prospect (`sales_coach_analyze`) | Haiku puis Sonnet | 58 | 37 700 | 5,50 $ | ~8,10 $ |
| Analyse client (`sales_coach_analyze_client`) | Haiku puis Sonnet | 59 | 46 200 | 5,40 $ | ~7,70 $ |
| Recap (`sales_coach_recap`) | Haiku puis Sonnet | 120 | 23 300 | 4,60 $ | ~6,30 $ |
| Faits du call pour HubSpot (`sales_coach_call_facts`) | Sonnet | 154 | 13 900 | 4,90 $ | 4,90 $ |
| Vérification "sans carte" (`sales_coach_no_deal_check`) | Haiku / Sonnet | 109 | 6 900 | 1,60 $ | 1,60 $ |
| Rattachement à une carte (`sales_coach_deal_match`) | Haiku | 164 | 7 700 | 1,40 $ | 1,40 $ |
| Meeting interne ? (`sales_coach_internal_check`) | Haiku | 60 | 7 500 | 0,50 $ | 0,50 $ |
| **Total** | | | | **23,80 $** | **~30 $** |

Analyse, recap et faits du call partent **en parallèle** et reçoivent chacun le transcript
(`run-analysis.ts`). Les trois petites vérifications coûtent 3,50 $ à elles trois.

## 2. Les leviers, chiffrés

Économies estimées par mois, au volume des 30 derniers jours. "Après L1" : ce qu'il reste à gagner
une fois le refresh incrémental en place (les leviers se recouvrent, ils ne s'additionnent pas).

### 2.1 Refresh des fiches (81 $)

| Levier | Économie seul | Après L1 | Risque qualité | Effort |
|---|---|---|---|---|
| **L1. Refresh incrémental** : fiche actuelle + nouveautés seules | **~55 $** | | moyen | 1,5 à 2 jours |
| **L2. Coach brief seulement s'il y a lieu** | ~7,50 $ | ~1 $ | faible | 1 h |
| **L3. Suggestions HubSpot seulement s'il y a lieu** | ~7 $ | ~2 $ | faible | 1 h |
| L4. Déclencheur plus strict (ignorer emails sortants, notes internes) | ~15 à 20 $ | ~4 $ | faible à moyen | 2 h |
| L5. Cache de prompt entre les 4 appels | ~22 $ | ~5 $ | faible à moyen | 1 jour |
| L6. Sonnet vers Haiku pour fields et programmes | ~30 $ | ~9 $ | **élevé** | 1 h |
| L7. Fusion fields + programmes en un appel | ~25 $ | ~7 $ | moyen | 1 jour |
| L8. Recaps au lieu des transcripts pour les meetings de plus de 60 jours | ~15 à 20 $ | 0 $ | faible à moyen | 1 h |
| L9. Cron toutes les deux semaines | ~40 $ | ~12 $ | moyen (fiches moins fraîches) | 5 min |

**L1, refresh incrémental (recommandé).** Le refresh envoie la fiche telle qu'elle est (fields et
programmes en JSON compact, ~8 à 10 k tokens) et seulement ce qui est arrivé depuis le dernier
passage : transcript du nouveau meeting s'il y en a un, nouveaux emails, notes et appels HubSpot,
nouveaux messages Slack. Consigne : ne renvoyer un champ que si une nouveauté l'ajoute, le complète
ou le contredit, sinon rien. La fusion actuelle s'y prête déjà : elle ne vide jamais un champ que
l'IA n'a pas renvoyé.
- Taille : ~55 k tokens par appel quand un meeting est arrivé (5 fiches sur 33 le 07/12), ~25 k
  sinon, soit ~29 k en moyenne au lieu de ~100 k. Les 4 appels passent de 81 $ à ~25 $.
- Bonus : plus de réécritures. Le "What's new" ne montre que de vrais changements, et le brief
  n'est relancé que quand le programme change vraiment.
- Risque : un fait qui ne se lit qu'en croisant de vieux échanges n'est plus relu. Filet de
  sécurité : relecture complète (l'actuelle) sur demande (bouton) et à intervalle régulier ; une
  relecture complète de fields + programmes coûte ~0,47 $ par fiche, donc ~6,60 $ / mois si chaque
  fiche est relue une fois par trimestre. Avant bascule : banc de comparaison sur 5 comptes
  (ancien calcul complet vs incrémental, champ par champ), et réglage `client_refresh_mode` (full
  | incremental) pour revenir en arrière.

**L2 et L3, à faire tout de suite.** Le coach brief n'a besoin d'être refait que si un meeting est
arrivé, un programme a été ajouté ou son statut a changé, ou si l'on change une info de cadrage
saisie à la main ; aujourd'hui il l'est à chaque réécriture (33 fiches sur 33). Les suggestions
HubSpot ne servent que s'il reste des champs vides sur le deal et qu'un meeting ou un email entrant
est arrivé. Gain ~15 $ / mois, sans changer aucun prompt.

**Ce que je ne recommande pas.**
- L6 (Haiku pour fields et programmes) : -50 % sur ces deux appels, mais c'est l'extraction la plus
  exigeante (citations, confiance, dates de preuve, sur un long contexte). Le Sales Coach vient de
  repasser sur Sonnet après un audit de qualité (3 erreurs graves sur 9 analyses) : même risque ici.
- L7 (fusion fields + programmes) : un seul énorme schéma de sortie, risque de réponse coupée et de
  baisse de qualité, pour un gain que L1 rend petit.
- L9 (cron bimensuel) : divise le coût par deux mais aussi la fraîcheur des Next actions et du
  health, alors que L1 rend le passage hebdomadaire bon marché.
- L5 (cache) et L8 (recaps pour les vieux meetings) : utiles seulement si L1 n'est pas fait. L8 est
  un bon palliatif d'une heure si L1 attend.
- L4 (déclencheur strict) : gain modeste après L1, et un email sortant peut porter une vraie info
  (bon de commande, dates de contrat). À garder en option.

### 2.2 Sales Coach (~30 $)

| Levier | Économie | Risque qualité | Effort |
|---|---|---|---|
| **S1. Transcript partagé par le cache de prompt** entre analyse, recap et faits du call | **~8 à 9 $** | faible | 1 jour |
| S2. Recap produit par l'appel d'analyse (fusion) | ~6 $ | moyen | 0,5 à 1 jour |
| S3. Haiku pour la vérification "sans carte" | ~0,70 $ | moyen (décide d'un DM) | 1 h |

**S1 (recommandé).** Les trois appels Sonnet reçoivent le même transcript. En les enchaînant (analyse
d'abord, puis recap et faits du call) avec un préfixe commun (mêmes outils déclarés, transcript et
faits du meeting dans le prompt système marqué en cache, consigne propre à chaque appel dans le
message), le recap et les faits du call relisent le transcript au prix du cache (0,05 x en lecture
sur Sonnet 5.5). Les prompts eux-mêmes ne changent pas. Coût : le recap Slack part 30 à 60 secondes
plus tard (appels en série au lieu d'en parallèle).

**S2 (option).** Le recap devient une partie de la sortie de l'analyse : un appel en moins par
meeting. Mais l'analyse produit déjà ~6 500 tokens en schéma strict et sa qualité a été durement
calée le 04/12 : à ne faire qu'avec le banc `scripts/test-analysis-check.mts`.

**S3 : non.** 0,70 $ par mois pour une décision qui envoie (ou pas) un DM aux commerciaux.

## 3. Ordre recommandé

1. **L2 + L3** (2 h, ~15 $ / mois, risque faible).
2. **L1** refresh incrémental, avec banc de comparaison sur 5 comptes, réglage `client_refresh_mode`
   et relecture complète trimestrielle (2 jours, ~40 $ / mois de plus après L2 + L3).
3. **S1** cache du transcript dans le Sales Coach (1 jour, ~8 $ / mois).
4. Si L1 tarde : **L8** en palliatif (1 h).

| | Aujourd'hui | Après 1 à 3 |
|---|---|---|
| Refresh des fiches | 81 $ | ~12 à 15 $ (+ ~7 $ de relectures trimestrielles) |
| Sales Coach (projeté) | ~30 $ | ~21 $ |
| **Total** | **~111 $** | **~40 $** |

## 4. Décisions pour Arthur

1. Go sur L2 + L3 tout de suite.
2. Go sur L1, et quel filet de sécurité : relecture complète trimestrielle (~7 $ / mois), mensuelle
   (~20 $ / mois) ou seulement sur demande.
3. Emails sortants et notes internes : continuent-ils de déclencher un refresh (L4) ?
4. Sales Coach : S1 accepté avec un recap Slack 30 à 60 s plus tard ? S2 à tenter ou non ?
