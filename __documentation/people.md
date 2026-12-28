# People : comment ça marche

> Section de CoachelloHQ pour les entretiens et les objectifs des salariés : `/people`, lien « People » en bas de la barre latérale. Ce document explique le fonctionnement pour ceux qui l'utilisent (salariés, managers, liste RH). Le détail technique (code, tables, routes) est dans le README, section People.
>
> État au 28/12/2026 : en test. Questions du check-in et critères du bilan repris du prototype de Gaspard, objectifs notés en étoiles au bilan.

L'interface est en anglais : les libellés cités ici (*Ready for 1:1*, *Submit*...) sont ceux de l'écran.

## En bref

People fait tourner l'année d'entretiens :

- un **kick-off** en début d'année : on fixe les objectifs de l'année et le plan de développement ;
- un **check-in** chaque trimestre (Q1, Q2, Q3) : un statut par objectif, sept critères notés en étoiles, trois questions ouvertes ;
- un **bilan** en fin d'année (*Year-end review*), qui remplace le check-in de Q4.

Les **objectifs de l'année** sont le fil rouge : fixés au kick-off, suivis à chaque check-in, évalués au bilan.

Slack prévient (invitations, rappels, étapes suivantes) ; on remplit sur le web, sur ordinateur comme sur téléphone.

## Les quatre règles

1. **Chacun écrit son côté, à l'aveugle.** Le salarié remplit son auto-évaluation, le manager son évaluation. Personne ne voit les réponses de l'autre avant que les deux soient envoyées.
2. **Personne n'écrit dans le texte d'un autre.** On compare les deux côtés au 1:1. Le manager écrit ensuite le compte-rendu ; le salarié l'accuse et peut y ajouter son commentaire.
3. **La liste officielle des objectifs est tenue par le manager.** Chacun propose ses objectifs au kick-off ; après le 1:1, le manager écrit la liste convenue. En cours d'année, seul le manager actuel la modifie. Le salarié ne peut ni la modifier ni la supprimer.
4. **C'est confidentiel.** Le contenu n'est lu que par le salarié, son manager et la liste RH. Les admins de CoachelloHQ n'ont aucun droit particulier dans People. Rien ne passe dans CoachelloAI, les Agents ou le MCP, et les messages Slack ne contiennent jamais de contenu d'entretien.

## Qui fait quoi

| Rôle | Qui | Ce qu'il fait |
|---|---|---|
| Salarié | chaque participant | remplit son côté, propose ses objectifs au kick-off, donne un statut à chaque objectif aux check-ins, accuse le compte-rendu |
| Manager | le manager réglé dans l'admin | remplit son côté pour chacun de ses reports, tient les 1:1, écrit le compte-rendu et la liste d'objectifs convenue, ajuste les objectifs en cours d'année |
| Liste RH | quelques personnes désignées | seule à accéder à l'admin (campagnes, managers, questions, messages Slack, suivi) ; lit tout ce qui est envoyé |

Un manager est aussi salarié pour ses propres entretiens, et un membre de la liste RH aussi.

## L'année type

| Période indicative | Campagne | Objectifs |
|---|---|---|
| Janvier | Kick-off | chacun propose 3 à 5 objectifs, le manager écrit la liste convenue après le 1:1 |
| Avril | Q1 check-in | un statut par objectif : *On track*, *At risk*, *Off track*, *Done* |
| Juillet | Q2 check-in | idem |
| Octobre | Q3 check-in | idem |
| Décembre ou début janvier | Year-end review | une note de 1 à 5 étoiles par objectif |

- La liste RH choisit les dates de chaque campagne : ce calendrier n'est qu'un repère.
- Il n'y a pas de check-in Q4 : le bilan le remplace.
- Le bilan de l'année N et le kick-off de N+1 sont deux campagnes distinctes. Mieux vaut les caler la même semaine, voire dans le même 1:1, pour éviter deux gros entretiens en un mois.
- Chaque campagne porte son année : le bilan 2026 évalue les objectifs 2026, le kick-off 2027 crée ceux de 2027.

## Une campagne, étape par étape

Exemple : la campagne « Q1 2027 check-in », pour Camille et son manager Sam.

```
Ouverture → chacun remplit son côté → les deux se révèlent → 1:1 → compte-rendu du manager → accusé du salarié
```

### 0. La liste RH crée la campagne

Dans *Admin > Campaigns > New campaign* :

- le type (Kick-off, Check-in avec son trimestre, Year-end review) et l'année ; le nom est proposé automatiquement ;
- les participants : par défaut, toutes les personnes qui participent et ont un manager ;
- trois dates : l'ouverture, la date limite des évaluations, la date limite des 1:1 (par défaut aujourd'hui, J+9 et J+16) ;
- une note facultative, ajoutée aux invitations ;
- les jours de rappel, repris des réglages.

La campagne peut être enregistrée en brouillon, programmée (elle s'ouvre à 9h, heure de Paris, le jour prévu) ou ouverte tout de suite.

À l'ouverture :

- les questions sont figées : les modifier ensuite ne touche pas une campagne déjà ouverte ;
- chaque participant reçoit une review, avec son manager du moment ;
- les invitations Slack partent : une au salarié, une seule au manager pour toute son équipe ;
- une campagne refuse de s'ouvrir tant qu'un participant n'a pas de manager, et dit qui régler.

### 1. Chacun remplit son côté

Camille reçoit un message Slack avec un bouton *Open my check-in*. Sam reçoit un seul message qui liste ses reports.

- Le formulaire commence par le bloc objectifs, puis les critères notés en étoiles, puis les questions ouvertes. Un panneau rappelle les dates, la note de la campagne et la review précédente.
- Chacun voit ce qu'il avait répondu la dernière fois, sous chaque objectif et chaque critère (« Your answer at the Q1 2027 check-in: On track », « Your rating at the Q1 2027 check-in: 4/5 »). Seulement ses propres réponses, jamais celles de l'autre.
- Les réponses s'enregistrent toutes seules, en brouillon. Un brouillon n'est visible que de son auteur.
- *Submit* vérifie que rien d'obligatoire ne manque : les questions obligatoires (dont chaque critère en étoiles), plus au moins un objectif proposé au kick-off, un statut pour chaque objectif au check-in ou une note pour chaque objectif au bilan.
- Après l'envoi, on peut encore corriger (*Edit my answers*) tant que l'autre n'a pas envoyé.

### 2. Les deux côtés se révèlent (*Ready for 1:1*)

Dès que les deux côtés sont envoyés :

- les réponses apparaissent côte à côte, question par question, et un message Slack prévient les deux. Sur un critère, un écart de 2 étoiles ou plus entre les deux est signalé (*Gap of 2 stars*) ;
- les réponses ne changent plus ;
- les statuts d'objectifs restent ceux donnés par chacun. Si Camille dit *On track* et Sam *At risk*, les deux s'affichent : l'outil ne tranche pas, l'écart est un sujet pour le 1:1.

### 3. Le 1:1, puis le compte-rendu

Sam tient le 1:1 (en dehors de l'outil) avant la date limite des 1:1, puis clôt la review :

- la date du 1:1 et un *Summary and next steps*, obligatoire ;
- au kick-off, en plus, la liste d'objectifs convenue. Elle est préremplie avec les propositions des deux côtés, doublons fusionnés, et Sam l'ajuste (au moins un objectif). Cette liste devient la liste officielle de l'année.

Camille reçoit un message Slack.

### 4. Le salarié accuse lecture

Camille lit le compte-rendu et l'accuse, avec un commentaire facultatif (une précision, un désaccord). Sam peut corriger son compte-rendu jusqu'à cet accusé ; ensuite il est figé.

### Les statuts affichés

| Statut | Ce que ça veut dire |
|---|---|
| *To do* | aucun des deux n'a envoyé |
| *Waiting for you* / *Waiting for Sam* | un côté est envoyé, l'autre pas |
| *Ready for 1:1* | les deux sont envoyés, les réponses sont révélées |
| *To acknowledge* | (vu par le salarié) le compte-rendu est écrit et attend son accusé |
| *Completed* | le manager a écrit le compte-rendu (pour le salarié : une fois qu'il l'a accusé) |
| *Cancelled* | la review a été annulée par la liste RH |

### Les rappels

- Les rappels se calent sur les échéances. Par défaut : 3 jours avant, le jour même et 3 jours après.
- Le salarié qui n'a pas envoyé son côté est relancé autour de la date limite des évaluations.
- Le manager reçoit un seul message qui liste ce qui manque pour chaque report : son évaluation (autour de la date limite des évaluations), puis le 1:1 à clore (autour de la date limite des 1:1).
- Tout part les jours ouvrés, à partir de 9h (heure de Paris). Un rappel qui tombe un week-end part le lundi, et le même rappel ne part jamais deux fois.
- La liste RH peut aussi relancer à la main depuis le suivi de la campagne : *Remind late now* relance tous ceux à qui il manque quelque chose (une fois par jour au plus), *Remind* relance une seule review.

### Fin de campagne et cas particuliers

Depuis le suivi d'une campagne, la liste RH peut :

- **clôturer** (*Close campaign*) : les rappels s'arrêtent et on ne peut plus remplir ni envoyer un côté. Une review dont les deux côtés sont envoyés peut encore être clôturée après le 1:1, puis accusée ;
- **ajouter un participant** oublié ou arrivé entre-temps : si la campagne est ouverte, il est invité tout de suite, son manager aussi ;
- **retirer quelqu'un**, tant que la campagne n'est pas ouverte. Après l'ouverture, on **annule sa review** (départ, congé) : plus de rappels, ce qui a été envoyé reste dans l'historique. Une review annulée se rétablit ;
- **changer le manager d'une review**, pour cette campagne seulement : le nouveau manager reçoit l'invitation. Le manager permanent se règle dans *Admin > People* ;
- **supprimer la campagne**, avec toutes ses reviews et leurs réponses, après confirmation. C'est irréversible.

Pour quelqu'un qui arrive en cours d'année : une campagne Kick-off avec ce seul participant.

## Les objectifs

### Leur cycle

1. **Kick-off** : chacun propose ses objectifs de son côté, à l'aveugle, chacun avec sa façon de le mesurer (3 à 5 conseillés, 8 au plus).
2. **Après le 1:1** : le manager écrit la liste convenue, qui devient la liste officielle de l'année.
3. **Check-ins** : chacun donne un statut et un commentaire par objectif.
4. **Bilan** : chacun note chaque objectif de 1 à 5 étoiles, avec un commentaire.

### Qui peut les modifier

- **Le manager actuel** : ajouter, modifier, abandonner avec une raison, rétablir. Après le kick-off, un objectif ne se supprime plus : il s'abandonne, reste visible (barré) dans l'historique et ne figure plus dans les campagnes ouvertes ensuite.
- **Le salarié** : lit la liste, ne la modifie ni ne la supprime jamais. Pour faire évoluer un objectif en cours d'année, il en parle à son manager.
- **La liste RH** : lit.

Si des objectifs existaient déjà avant le kick-off et que le manager ne les reprend pas dans la liste convenue, ils sont abandonnés avec la raison « Not kept at the kick-off », jamais supprimés.

### La page de progression

Chaque personne a une page de progression (*My progress* pour soi) : une grille objectifs × Kick-off, Q1, Q2, Q3, Year-end, avec le statut donné par chacun une fois les deux côtés envoyés (un seul statut s'ils sont d'accord, les deux sinon), et les reviews de l'année. Elle est visible par la personne, son manager actuel et la liste RH.

## Les écrans

- **My reviews** (accueil) : la prochaine étape, ce qui attend le manager, mes objectifs de l'année avec mon dernier statut et celui de mon manager, l'historique.
- **Une review** : le formulaire de son côté, puis les deux côtés côte à côte, le compte-rendu et l'accusé.
- **My team** (managers) : chaque report, sa review en cours, ses objectifs, son dernier entretien. La liste RH voit *Team* : toute l'équipe, groupée par manager.
- **Progression d'une personne** : voir plus haut.
- **Admin** (liste RH seulement) : quatre onglets, détaillés plus bas.

## Qui voit quoi

| | Le salarié | Son manager | La liste RH | Tous les autres, admins CoachelloHQ compris |
|---|---|---|---|---|
| Côté salarié | toujours | une fois les deux côtés envoyés | dès qu'il est envoyé | jamais |
| Côté manager | une fois les deux côtés envoyés | toujours | dès qu'il est envoyé | jamais |
| Compte-rendu et commentaire du salarié | oui | oui | oui | jamais |
| Objectifs et progression | lecture | lecture et modification | lecture | jamais |
| Admin de People | non | non | oui | non |

- Un brouillon n'est lu que par son auteur, jamais par la liste RH.
- « Son manager » : celui de la review, ou le manager actuel pour l'historique. Après un changement de manager, le nouveau voit l'historique de la personne ; l'ancien garde l'accès aux reviews qu'il a menées.
- Un membre de la liste RH voit ses propres entretiens comme n'importe quel salarié.
- Ces règles sont appliquées par le serveur : un contenu non autorisé ne quitte jamais l'application, il n'est pas simplement masqué à l'écran.
- Limite assumée : quelqu'un qui accède directement à la base de données (Supabase) peut tout lire. Cet accès doit rester restreint.

## Slack

Le bot de CoachelloHQ envoie des messages privés, avec un bouton vers la bonne page. Ils ne contiennent jamais de contenu d'entretien : des noms, la campagne, des dates.

| Message | À qui | Quand |
|---|---|---|
| Invite · employee | chaque participant | à l'ouverture de la campagne |
| Invite · manager | chaque manager, un seul message pour son équipe | à l'ouverture |
| Reminder · employee | le salarié qui n'a pas envoyé son côté | aux jours de rappel |
| Reminder · manager | chaque manager, avec la liste de ce qui manque | aux jours de rappel |
| Both submitted | le salarié et le manager | quand les deux côtés sont envoyés |
| Completed | le salarié | quand le manager a écrit le compte-rendu |

- Les textes se modifient dans *Admin > Messages & settings*, avec des variables (`{first_name}`, `{campaign}`, `{due_date}`...), un aperçu et *Send me a test*.
- Trois modes : **Off** (rien ne part ; les invitations partiront au passage en On), **Test** (tout part à la personne qui a créé la campagne, avec le nom du vrai destinataire ; c'est le mode par défaut) et **On** (envoi réel).
- Une personne sans compte Slack relié ne reçoit rien : l'échec apparaît dans la colonne Slack du suivi de campagne.

## L'admin (liste RH)

- **Campaigns** : les campagnes ouvertes, programmées, en brouillon et clôturées, et *New campaign*. Pour chacune, le suivi : qui a rempli quoi, statut, Slack, et les actions décrites plus haut. On y ouvre une review pour lire ce qui a été envoyé (jamais les brouillons).
- **People** : pour chaque personne, son manager, son poste et *Participates*. Toute personne qui s'est connectée une fois à CoachelloHQ y apparaît ; lui donner un manager l'inscrit aux prochaines campagnes.
- **Questions** : les questions de chaque type d'entretien (voir plus bas).
- **Messages & settings** : le mode Slack, les textes des messages, les jours de rappel par défaut, la liste RH (*HR access*, modifiable par ses seuls membres) et *Run the daily job now*, qui lance tout de suite le passage quotidien.

## Les questions par défaut

Le bloc objectifs est toujours en tête du formulaire et ne se retire pas. Les questions, elles, se gèrent par type dans *Admin > Questions* : en ajouter, en retirer, les réordonner, changer le libellé, le format (texte, étoiles de 1 à 5 avec un commentaire facultatif, niveau de performance), qui répond (salarié, manager ou les deux) et si la réponse est obligatoire. *Reset to default* revient aux questions ci-dessous. Un changement vaut pour les campagnes ouvertes ensuite.

Les questions du check-in et les critères du bilan viennent du prototype de Gaspard. Les sept **critères** sont notés de 1 à 5 étoiles par les deux côtés, chacun avec un commentaire facultatif, et sont les mêmes au check-in et au bilan pour suivre un critère sur l'année : *Quality of work*, *Collaboration and team spirit*, *Autonomy and initiative*, *Communication*, *Well-being and workload*, *Motivation and engagement*, *Skills development*. Le critère « atteinte des objectifs » du prototype n'est pas repris : le bloc objectifs note déjà chaque objectif.

Le niveau de performance a quatre crans : *Below expectations*, *Partially meets expectations*, *Meets expectations*, *Exceeds expectations*.

**Kick-off** (en plus des objectifs proposés)

| Qui | Question | Obligatoire |
|---|---|---|
| Salarié | What do you want to learn or develop this year? | oui |
| Salarié | What support do you need from your manager or from Coachello? | |
| Salarié | Where would you like to be in one to two years? | |
| Manager | Your expectations for this year: priorities, scope, ways of working | oui |
| Manager | Development plan: trainings, projects or responsibilities planned this year | |

**Check-in** (en plus du statut de chaque objectif)

| Qui | Question | Obligatoire |
|---|---|---|
| Les deux | les sept critères, en étoiles | oui |
| Les deux | Biggest achievement this quarter | |
| Les deux | Main difficulty this quarter | |
| Les deux | Support or training needed | |
| Manager | Priorities for next quarter | |

**Year-end review** (en plus de la note de chaque objectif)

| Qui | Question | Obligatoire |
|---|---|---|
| Les deux | les sept critères, en étoiles | oui |
| Salarié | Your main achievements this year | oui |
| Salarié | What could have gone better? What did you learn? | |
| Salarié | Overall self-assessment (niveau de performance) | oui |
| Salarié | Career wishes and training needs for next year | |
| Salarié | Feedback for your manager and for Coachello | |
| Manager | Strengths | oui |
| Manager | Areas to improve | oui |
| Manager | Overall performance (niveau de performance) | oui |
| Manager | Development priorities for next year | |

## Mise en route

1. Appliquer la migration `supabase/migrations/reviews.sql` dans Supabase, une seule fois. Sans elle, People affiche « People is not set up yet ».
2. Écrire la première liste RH en base (requête dans le README, section People). Ensuite, ses membres la gèrent dans l'admin.
3. *Admin > People* : régler le manager et le poste de chacun. Chaque personne doit s'être connectée une fois à CoachelloHQ.
4. *Admin > Messages & settings* : garder le mode Test, relire les messages, lancer une campagne de test (on reçoit tout soi-même).
5. Passer en mode On, puis lancer les vraies campagnes : le bilan 2026 et le kick-off 2027.

## Ce que People ne fait pas, volontairement

- Pas de 360 ni de feedback entre collègues : voir la dernière partie.
- Pas de salaire.
- Pas d'IA : ni résumé, ni suggestion d'objectifs.
- Pas d'export PDF, pas de saisie depuis Slack.
- L'entretien professionnel (obligation légale en France tous les deux ans, sur l'évolution et la formation) reste distinct. Le bilan peut en porter les questions, mais l'outil ne garantit pas la conformité.

## Ouverture : ajouter un mini 360

Aujourd'hui, People est un face-à-face : le salarié et son manager. Le seul retour vers le haut est la question du bilan *Feedback for your manager and for Coachello*. Un 360 ajoute l'avis des gens autour de la personne : des collègues et, pour un manager, ses propres reports.

### Ce que ce serait

Une version légère, branchée sur le bilan :

- **Une fois par an, au bilan.** Les retours arrivent avant le 1:1 et nourrissent la discussion.
- **3 à 5 relecteurs par salarié.** Le salarié les propose, son manager valide ou ajuste. Sans validation, on finit par ne choisir que des proches.
- **Le feedback ascendant pour les managers** : leurs reports sont ajoutés d'office comme relecteurs. C'est souvent la partie la plus utile.
- **Trois questions courtes, cinq minutes** : *What should Camille keep doing?*, *What could Camille do differently?* et, en option, une note de 1 à 5 sur la collaboration.
- **Slack pour la demande** : un message par relecteur, une relance, et la possibilité de décliner (« je travaille trop peu avec cette personne »).
- **La même logique que le reste** : chaque relecteur écrit son texte et personne ne le modifie. Les retours apparaissent au salarié et au manager à l'étape *Ready for 1:1*, avec les deux évaluations. La liste RH suit l'avancement (combien de retours reçus par personne) et lit le contenu, comme pour le reste.

### La vraie décision : signé ou anonyme

- **Signé pour tous** : le plus simple et le plus honnête.
- **Signé pour le manager, anonyme pour le salarié**, avec au moins trois réponses pour afficher quoi que ce soit.
- **Anonyme pour tous**.

Dans une petite équipe, l'anonymat est fragile : avec trois relecteurs choisis, on devine vite qui a écrit quoi.

### Ce que ça demande

Un chantier moyen, bien plus petit que la base :

- une table pour les demandes et les réponses ;
- une option sur la campagne de bilan ;
- l'écran de choix des relecteurs, avec la validation du manager ;
- un formulaire relecteur ;
- deux messages Slack (demande et relance) ;
- les questions modifiables dans l'admin ;
- les règles d'accès, anonymat compris, appliquées par le serveur.

### Proposition

Un mini 360 **signé**, au bilan seulement, avec le feedback ascendant pour les managers : le plus simple à faire tourner, et cohérent avec le principe « chacun écrit, on regarde ensemble ». À lancer après un premier cycle sans 360, pour ne pas charger le tout premier bilan.
