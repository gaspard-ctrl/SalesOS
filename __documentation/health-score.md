# Health score et scores d'usage : le calcul, de bout en bout

> Référence du calcul en production (code : `lib/clients/health.ts`, `lib/clients/adoption.ts`,
> `lib/clients/health-compose.ts`). Modèle validé par Arthur le 2026-12-11. Dans le produit, chaque
> score a un bouton (i) qui montre ce détail au survol, et la carte santé ouvre le détail complet.
> Ce document doit suivre le code : toute règle changée ici se change là-bas, et inversement.

## 1. La formule

```
Health = 40 % Relationship + 40 % Usage + 20 % Satisfaction

  Relationship = 70 % engagement (HubSpot + Claap) + 30 % ton des échanges, 0 à 100
  Usage        = moyenne de Activation et Retention (plateforme), 0 à 100
  Satisfaction = la note des sessions sur 90 jours (plateforme), 0 à 100
```

- Labels inchangés : **Healthy** à partir de 70, **Needs attention** de 40 à 69, **At risk** sous 40.
- **Une donnée absente ne coûte jamais de points.** Un pilier non noté sort du calcul et son poids
  est partagé entre les piliers notés, au prorata. Exemple : Satisfaction non notée (moins de 10
  notes) : Relationship 50 % et Usage 50 %. Client non relié à la plateforme : Health = Relationship.
- Impact (objectifs atteints, progression des skills) est retiré tant que la plateforme ne l'expose
  pas.
- Réglage `platform_adoption` : `off` (relation seule, rien n'est collecté), `shadow` (tout est
  calculé et visible des admins, mais le score affiché reste la relation seule ; la carte montre
  "With usage: X" pour comparer), `on` (**défaut depuis le 2026-12-11** : le score composé partout).

## 2. Relationship : 70 % engagement + 30 % ton (décision du 2026-12-11)

```
Relationship = 70 % Engagement + 30 % Ton des échanges
  Engagement = 50 + points des 5 signaux ci-dessous, borné entre 0 et 100
  Ton        = note de 0 à 100 donnée par l'IA
```

Pas de ton lisible (aucun meeting ni email du client sur 90 jours, ou juge IA en échec) :
Relationship = Engagement, sans pénalité.

| Signal d'engagement | Paliers |
|---|---|
| Dernier contact (email, call, meeting HubSpot ou Claap ; une note interne ne compte pas) | dans le délai "frais" +20, jusqu'au délai "ok" +5, jusqu'au délai "calme" −10, au-delà −25, aucun contact daté −15 |
| Meetings Claap sur 90 jours | 3 ou plus +15, 2 +5, 1 : 0 en Running (−5 en Onboarding / Renewal), aucun −15 |
| Activité HubSpot sur 30 jours | 5 ou plus +10, 1 à 4 : 0, aucune −5 |
| Interlocuteurs client actifs sur 90 jours | 3 ou plus +5, 2 : 0, un seul −10 (champion fragile), aucun : 0 (déjà pénalisé par le dernier contact) |
| News à risque sur 90 jours (leadership, restructuration, M&A, importance haute) | −10 |

Délais selon la phase du compte : Onboarding et Renewal 14 / 30 / 60 jours, Running 21 / 45 / 90.
Une source illisible (HubSpot ou Claap en panne) neutralise les pénalités qui en dépendent.

**Ton des échanges** : l'IA (Sonnet depuis le 2026-12-22, Haiku avant) lit les 3 derniers meetings
Claap et les 4 derniers emails envoyés par le client sur 90 jours, juge le client (pas notre équipe), donne un label et une note dans sa bande :
positif 70 à 100, neutre 45 à 69, négatif 0 à 44. Avant le 2026-12-11, le ton valait +10 / 0 / −15
points ; ces anciens jugements comptent 85 / 60 / 20 en attendant le prochain refresh. Exemple : un
engagement de 65 avec un ton positif à 85 donne 0,7 × 65 + 0,3 × 85 = 71 (l'ancien calcul donnait
75).

## 3. Usage = moyenne de Activation et Retention

Chaque thème est une **moyenne pondérée de composantes**, chacune notée sur 100 contre une cible
(logique du Sheet CSM, que les CSM connaissent). Une composante sans donnée ne pèse pas (et ne
s'affiche pas si la plateforme ne l'envoie pas). **Un thème n'est noté que si ses mesures disponibles couvrent au moins 30 % de son poids** :
une seule petite mesure ne suffit pas à juger. Usage = moyenne simple des deux thèmes, ou le seul
thème noté.

Le score se calcule sur le **coaching humain** si le compte en a, sur l'**AI** sinon. Human et AI ne
sont jamais additionnés (une même personne a souvent les deux).

### Activation : les inscrits démarrent-ils ?

| Composante | Poids | Mesure | Fenêtre | Note |
|---|---|---|---|---|
| Users who started | 60 | démarrés / inscrits | **cohorte mûre** : inscrits entre J-120 et J-31, chacun a eu 30 jours | 80 % ou plus = 100, linéaire jusqu'à 0 % |
| Time to first session | 20 | délai moyen avant la 1re session | même cohorte | 14 jours ou moins = 100, 45 jours ou plus = 0 |
| Enrolled vs planned (Onboarding seulement) | 20 | inscrits / "Planned participants" des programmes non arrêtés | actuel | 80 % ou plus = 100 |

- Moins de 10 inscrits dans la cohorte mûre : on prend l'historique complet ("All time"), dit dans
  la fenêtre. Moins de 10 inscrits au total : non noté.
- Compte signé il y a moins de 31 jours : pas d'activation (trop tôt).
- Un délai négatif (imports, réinscriptions) n'est jamais utilisé.

### Retention : reviennent-ils ?

| Composante | Poids | Mesure | Fenêtre | Note | Disponible |
|---|---|---|---|---|---|
| Active in the last 30 days | 30 | actifs sur 30 jours / inscrits | compté aujourd'hui | 50 % ou plus = 100 | à la livraison du champ plateforme |
| Consumption pace | 25 | (crédits utilisés / total) / (part du contrat écoulée) | contrat en cours | 0,9 ou plus = 100, 0,5 ou moins = 0 | comptes à crédits, dates de contrat connues, après 25 % du contrat |
| Sessions per started user | 20 | sessions moyennes par user qui a démarré | historique | 80 % des sessions prévues par coaché (programmes de la fiche) = 100 ; sans nombre prévu, 6 sessions (humain) ou 5 (AI) | oui (10 démarrés minimum) |
| Completion | 10 | sessions réalisées / allouées | historique | 60 % ou plus = 100 | à la livraison du champ plateforme |
| Stopped after 1 session | 15 | arrêtés après 1 session / démarrés | historique | 5 % ou moins = 100, 30 % ou plus = 0 | oui (10 démarrés minimum) |

Pourquoi Retention manquait : ses deux meilleures mesures (actifs sur 30 jours, complétion) sont des
champs acceptés par le dev plateforme le 25/11 et toujours pas livrés, et le rythme de consommation
demande les dates du contrat dans HubSpot. Il ne restait que les arrêts après 1 session (15 % du
poids). Depuis le 2026-12-11, "Sessions per started user" (donnée déjà fournie) sert de mesure de
profondeur en attendant la complétion : sans dates de contrat, Retention couvre 35 % de son poids et
est notée ; avec, 60 %.

Dates du contrat : début = `contract_start_date` du deal HubSpot, sinon la date de signature ; fin =
`contract_end_date` HubSpot, sinon une date trouvée dans les échanges, sinon celle de la plateforme
(à sa livraison). Jamais une règle de durée.

## 3 bis. Santé d'un programme (décision d'Arthur du 2026-12-21)

```
Program health = 50 % Relationship du compte + 50 % Usage du programme
```

Pour les programmes de la **plateforme** (liste /clients, onglet Usage). La relation est la même pour
tous les programmes d'un compte. Pas de satisfaction : l'API ne filtre pas les notes par programme.
Code : `lib/clients/platform-programs.ts` (`scoreProgram`), barèmes communs avec le compte dans
`lib/clients/usage-rules.ts`. Le health du compte ne change pas.

| Usage du programme | Règle |
|---|---|
| Activation | % démarrés (poids 60, 80 % = 100) et délai avant la 1re session (poids 20), sur tout l'historique du programme |
| Retention | sessions par user démarré (poids 20 ; sessions prévues du programme des échanges, sinon 6 en humain, 5 en AI) et arrêts après 1 session (poids 15, **humain seulement**) |
| Moins de 10 démarrés | seul le % de démarrés compte : trois users très actifs ne doivent pas faire passer pour sain un programme que personne n'ouvre |
| Moins de 5 inscrits | pas de note |
| Lancé depuis moins de 30 jours | pas de note ("Too early") |

⚠ **Arrêts après 1 session en AI** : la plateforme ne les mesure pas (0, ou le chiffre du coaching
humain recopié, vérifié le 2026-12-21 sur 72 entreprises). Exclus des programmes AI ; le score du
**compte** (§3) les compte encore, ce qui gonfle la Retention des comptes AI. À trancher.

## 4. Satisfaction

Une seule note, la première disponible dans cet ordre (10 notes minimum) :

1. note des sessions des 90 derniers jours ;
2. note de la plateforme des 90 derniers jours ;
3. note des sessions de tout l'historique (dit dans la fenêtre).

Compte 100 % AI : note AI (90 jours, puis historique), puis plateforme. Note ramenée sur 100, 40
points par point de note (échelle d'Arthur du 2026-12-11) :

| Note | 5,0 | 4,8 | 4,5 | 4,2 | 4,0 | 3,5 | 3,0 | 2,5 ou moins |
|---|---|---|---|---|---|---|---|---|
| Score | 100 | 92 | 80 | 68 | 60 | 40 | 20 | 0 |

Avant, tout compte au-dessus de 4,5 était à 100. Seul un 5,0 parfait vaut encore 100.

## 5. Exemple réel, compte anonymisé (données du 11/12, passage à blanc)

- Activation : 11 démarrés sur 20 inscrits de la cohorte mûre (13/08 au 10/11) = 55 % → **69** ;
  délai moyen 17 jours → **91**. Activation = (69 × 60 + 91 × 20) / 80 = **75**.
- Retention : 11,8 sessions par user démarré (cible 4,8 sans nombre prévu) → 100 ; arrêts après
  1 session 30 sur 525 = 6 % → 97. Retention = (100 × 20 + 97 × 15) / 35 = **99** (35 % du poids
  mesuré : le rythme de consommation attend les dates du contrat).
- Usage = (75 + 99) / 2 = **87**.
- Satisfaction : 5,0 sur 93 notes des 90 derniers jours → **100**.
- Avec une relation à 60 : Health = 60 × 0,4 + 87 × 0,4 + 100 × 0,2 = **79**.
- Alerte déclenchée : **Low activation** (55 % sous le seuil de 60 %), alors que le taux historique
  est de 84 % : les nouveaux inscrits démarrent beaucoup moins que les anciens.

## 6. Potentiel (hors health, en beta)

Affiché dans l'onglet Usage de la fiche, dans la vue Map de /clients et, depuis le 2026-12-22, dans
une petite carte **Potential** de Key insights (sous la carte Usage : un fait par signal, les points
dans le (i)). Marqué **Beta** : la pondération reste à valider avec les CSM.

Répartition décidée par Arthur le 2026-12-28 : **relation 50, usage 30, notes des sessions 10,
effectif 10**. Score = points gagnés / points des blocs mesurables. **Sans lecture de la relation, pas
de score** ; il faut aussi au moins une autre mesure. La carte dit sur combien de points il repose.

### Relation (50) : la lecture approfondie

`readRelationship` (lib/clients/relationship-read.ts, Sonnet), un appel à part du juge de ton du §2 :
celui-ci compte dans le health et ne lit que la fin de 3 meetings. Matière : les 6 derniers meetings
des 6 derniers mois en transcript entier (36 000 caractères par meeting, 110 000 en tout, début et fin
gardés si ça dépasse), les 12 derniers emails du client, 6 au moins venus d'autres
domaines s'il y en a (filiales du client, dont l'IA écarte les coachs et partenaires), et 5 des nôtres
pour le contexte.

| Critère (noté de 0 à 4) | Points | Question |
|---|---|---|
| Wants more than today | 18 | Le client veut-il acheter plus que son périmètre actuel ? |
| Openings outside the current scope | 12 | D'autres équipes, entités, décideurs ou entreprises entrent-ils dans la conversation ? |
| Convinced of the value | 8 | Cite-t-il des bénéfices concrets, les défend-il en interne ? |
| Drives the relationship | 7 | Prend-il des initiatives, se projette-t-il avec des étapes datées ? |
| Budget and decision maker | 5 | Peut-il acheter davantage à Coachello ? |
| Frein dit par le client | -5 ou -15 | -5 surmontable, -15 budget coupé, arrêt annoncé, sponsor parti sans relais |

Points d'un critère = maximum x note / 4. **Le code décide** (`settleRead`) :

- une note au-dessus de 0 exige un extrait retrouvé **mot pour mot** dans l'échange, et pas dit par une
  personne de Coachello ; sinon l'IA est relancée une fois, puis le critère n'est pas mesuré (la note
  se fait sur les autres, ramenée sur 50) ;
- une expansion au conditionnel ("on pourrait", "maybe"...) est plafonnée à 2.

Relue seulement quand un échange est nouveau. En échec, la lecture précédente reste. Stockée dans
`clients.health.relationship_read`, sans effet sur le health. Changer un poids ne demande pas de
relire ; changer les critères demande d'augmenter `READ_VERSION` (tous les comptes sont relus une fois).
Coût mesuré : environ 0,12 $ par lecture. Stabilité mesurée sur 8 comptes lus deux fois : 0 à 3 points
d'écart sur le Potentiel pour 7 comptes, 9 pour le dernier, même niveau partout.

**Lecture provisoire**, tant que la fiche n'a pas été relue : ton sur 20, plus 30 si l'ancienne lecture
(2026-12-22) avait une expansion demandée, 15 si elle était évoquée. L'écran dit "Quick read, provisional".

### Usage (30)

| Mesure | Points | Tous les points à | Repli si la mesure manque |
|---|---|---|---|
| Crédits utilisés vs achetés | 12 | 90 % utilisés, ou projetés en fin de contrat | Nouveaux inscrits sur 90 jours, tous les points à +20 % (10 inscrits d'avant au moins) |
| Users démarrés | 12 | 80 % des inscrits d'il y a plus de 30 jours (5 au moins) | Onboarding terminé, 80 % |
| Sessions par user démarré | 6 | Même cible que Retention (§3), 10 démarrés au moins | Arrêts après une session |

Barème linéaire. Les crédits ne sont pas mesurés sous 10 achetés, sur un compte facturé à l'usage ou
100 % AI, ou quand moins de 25 % du contrat est écoulé et moins de 50 % utilisé. Si le repli manque
aussi, les points vont aux autres mesures : le bloc pèse toujours 30.

### Notes des sessions (10) et effectif (10)

Notes : 10 à partir de 4,8, 6 à partir de 4,5, 0 en dessous (compte 100 % AI : 4,5 et 4,2), même note
que le §4, 10 avis au moins. Effectif : inscrits vs `numberofemployees` de HubSpot, 10 sous 2 %, 6 sous
10 %, 3 sous 30 %, 0 au-delà ; inconnu ou moins de 50 : non mesuré. Les inscrits sont le plus grand des
deux types (human, AI), jamais leur somme.

Niveau : **High** à partir de 60, **Medium** de 30 à 59, **Low** sous 30.

Historique : deal d'expansion HubSpot retiré le 2026-12-21 (aucun deal ouvert sur les 37 comptes) ;
expansion (25) et ton (10) ajoutés le 2026-12-22, lus par le juge de ton ; remplacés le 2026-12-28 par
la lecture approfondie. Règles : `POTENTIAL_RULES`, lib/clients/adoption-types.ts ; calcul
`potentialOf`, lib/clients/adoption.ts.

## 7. Alertes

Seuils recalés le 2026-12-21 sur les vrais comptes (`ALERT_RULES`, lib/clients/adoption-types.ts : la
seule source, pour le calcul, les textes et les couleurs des KPI). Deux niveaux : **To handle**
(rouge) et **To watch** (orange). Avant, l'activation alertait sur 13 des 14 comptes vérifiés, et 22
comptes n'étaient pas vérifiés ; 44 alertes ouvertes sont passées à 32, trois au plus par compte.

L'onglet Usage ne montre que les alertes déclenchées, avec quoi faire. **See all checks** liste
toutes les vérifications avec leurs seuils, déclenchées ou non. Une alerte déclenchée s'ouvre dans
`client_alerts`, apparaît dans les Watch points, se met en pause 2 jours, 1 semaine ou 2 semaines, et
se résout seule quand la condition disparaît.

| Vérification | To handle | To watch | Mesurée si |
|---|---|---|---|
| Activation | moins de 40 % démarrés | 40 à 60 % | 5 inscrits depuis plus de 30 jours |
| Slow start | - | plus de 45 jours avant la 1re session | cohorte récente de 10, et Activation n'alerte pas déjà |
| Under-consumption | rythme sous 0,5 | 0,5 à 0,8 | crédits et dates de contrat connus, 25 % du contrat écoulé |
| Contract end | 30 jours ou moins | 31 à 90 jours | date de fin connue |
| Session rating (humain) | moins de 4,3 | moins de 4,6 | 5 avis en 90 jours |
| AI rating (compte 100 % AI) | moins de 3,8 | moins de 4,2 | 5 avis en 90 jours |
| Rating drop | - | −0,3 ou plus vs les 90 jours d'avant | 10 avis sur chaque période |
| Credits almost used up | - | 90 % utilisés, ou 110 % projetés à la fin | crédits connus ; muet quand le contrat est écoulé à 85 % |
| Paused users | - | +20 % en 28 jours, 5 users minimum | 4 semaines d'historique |
| Platform account | absent de 2 snapshots nocturnes réussis | - | toujours |

- **Population de l'activation** : les inscrits d'il y a 31 à 120 jours s'ils sont au moins 10 ; sinon
  tous les inscrits d'il y a plus de 30 jours (total moins la fenêtre 30 jours).
- "Credits almost used up" est une information (bleu) : hors Watch points et hors priorité.
- Recent activity (actifs 30 jours < 25 %), Last session (> 21 jours) et Credit expiry (< 60 jours avec
  > 20 % restants) apparaîtront seules quand la plateforme enverra ces champs.
- Retirées, faute de donnée : Early drop-off, Negative comments, AI builder demand.
- Les alertes n'entrent pas dans le health, seulement dans la priorité (§8).

## 8. Priorité et risque de churn (liste /clients)

```
Priorité = (100 − Health)
         + 15 par alerte d'usage ouverte et non mise en pause (3 au plus)
         + 20 si le contrat finit dans les 90 jours
         + 20 si un programme est à risque (jugement IA, Program scope)
         + jusqu'à 20 selon le facturé de l'année (part du plus gros compte de la liste)
```

Risque de churn **élevé** : Health < 40, ou Health < 70 avec un renouvellement dans les 90 jours.
Priorité d'un programme de la plateforme (Dashboard) : priorité de son compte + son risque lu dans les
échanges (25 à risque, 10 en Watch) + 15 si sa prochaine action est pour cette semaine. Le risque ne compte
qu'une fois : le plus fort entre celui du programme et les 20 points déjà dans le score du compte. À
égalité, la santé la plus basse d'abord.

"Priorities this week" : une ligne par **compte**, classée au score de son programme le plus urgent. L'écran
montre des faits (dernier contact, fin de contrat, programme à risque, crédits, users démarrés), pas les
composantes du score, puis l'action, sa raison et la personne. À égalité, la santé du compte la plus basse
d'abord. Un compte aux meetings pas encore confirmés n'y entre pas.

## 9. Fenêtres de dates

- Heure de Paris, jours entiers, une fenêtre finit **hier** : un chiffre ne bouge pas dans la journée.
- Sur 30 jours, 90 jours ou le contrat, les inscrits sont **ceux inscrits pendant la période**
  (cohorte), pas une activité récente. Les crédits sont l'état actuel, quelle que soit la période.
- `engaged_30d` de la plateforme = 1re session dans les 30 jours après l'inscription. C'était le
  "% actifs 30 j" du Sheet CSM, mal interprété comme une activité récente.

## 10. Fraîcheur

- **Le health ne bouge qu'une fois par semaine, le lundi** (décision d'Arthur du 2026-12-21), ou à la
  main sur une fiche : Refresh, Refresh usage, compte plateforme relié ou délié.
- Chiffres d'usage : chaque nuit à 03:00 (Paris), par de simples appels API. Les totaux de toutes les
  entreprises, et les fenêtres 30 j, 90 j et contrat des clients dont l'usage a bougé. Ni IA, ni score.
- Scores d'usage et de satisfaction, notes, programmes, dates du contrat et effectif : chaque lundi,
  ou au bouton **Refresh usage** d'une fiche (admin, une fois par heure). Entre deux lundis, les
  scores gardent leur valeur (`adoption.scores_at`) même si un chiffre a bougé depuis.
- Relationship : à chaque refresh de la fiche (chaque lundi, ou bouton Refresh). Engagement par règles ;
  ton relu par l'IA seulement si un échange n'a pas encore été lu.
- Donnée de plus de 3 jours (nuit) ou 10 jours (semaine) : bandeau "stale" sur l'onglet Usage et
  ligne "Platform usage" dans les données partielles de la carte santé.
