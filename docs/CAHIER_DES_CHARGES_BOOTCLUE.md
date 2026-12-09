# BootClue — Cahier des charges v0.1.0

**Produit** : CLI open source distribuée sur npm  
**Commande** : `bootclue check`  
**Emplacement dans le dépôt** : `docs/CAHIER_DES_CHARGES_BOOTCLUE.md`  
**Public initial** : développeurs de projets Node.js utilisant une base PostgreSQL locale via Docker Compose.

## 1. Problème et objectif

Après un clone, un changement de branche ou une modification de configuration, `npm run dev` peut échouer à cause d’une variable manquante, d’un conteneur arrêté ou d’un port incohérent. Le développeur doit rapprocher les informations de son fichier d’environnement, de Docker et des logs applicatifs.

BootClue automatise ces vérifications avant le démarrage. Une équipe installe et configure le package une fois dans le dépôt. Les membres continuent d’utiliser leur commande habituelle. Un diagnostic exploitable indique le problème observé, son emplacement quand il est connu et la prochaine action à effectuer.

Exemple cible :

```text
ERROR POSTGRES_PORT_MISMATCH — DATABASE_URL utilise localhost:5432.
Le service db publie le port interne 5432 sur le port hôte 5433.
Vérifiez le port dans .env ou dans votre environnement, puis relancez npm run dev.
```

## 2. Périmètre de la v0.1

| Inclus | Périmètre reporté |
|---|---|
| Node.js exécuté sur la machine hôte avec npm | Application exécutée à l’intérieur de Docker ou sur un hôte distant |
| PostgreSQL dans un service d’un projet Docker Compose local, à une seule réplique | Redis, MongoDB, autres services, autres orchestrateurs et projets Compose à plusieurs répliques |
| Une configuration explicite, un fichier d’environnement, un fichier Compose, une variable de connexion | Découverte automatique des workspaces, plusieurs fichiers Compose et règles par branche |
| Vérification TCP locale et rapport lisible ou JSON | Authentification PostgreSQL, état du schéma, migrations et requêtes SQL |
| Exécution manuelle et intégration dans `predev` | Extension VS Code, interface web et GitHub Action dédiée |

Le logiciel de développement peut être React, Vite, Next.js, Express ou un autre projet Node.js. BootClue travaille au niveau de sa configuration locale. Le dépôt BootClue reste indépendant de PulseChat. PulseChat peut servir de premier projet pilote.

## 3. Installation et parcours

### Configuration dans un projet consommateur

Après publication et vérification du nom sur le registre npm :

```bash
npm install --save-dev bootclue
```

Avant publication, installer le tarball produit par `npm pack` dans une application de test séparée. Si le nom npm est indisponible, choisir un scope npm détenu par le mainteneur. Le nom de l’exécutable reste `bootclue`. Mettre à jour les exemples d’installation avant de livrer.

Ajouter `bootclue.config.json`, puis fusionner cette entrée avec les scripts existants :

```json
{
  "scripts": {
    "predev": "bootclue check"
  }
}
```

Si un `predev` existe déjà, conserver ses actions et expliquer dans le README comment chaîner les commandes. L’exemple utilise `npm run dev`, qui déclenche le script `predev` correspondant. La commande manuelle du README doit fonctionner avec la dépendance locale, par exemple `npm exec -- bootclue check`.

### Répartition des responsabilités

| Action | Responsable |
|---|---|
| Déclarer les variables requises, le service et le port interne | Mainteneur du projet |
| Lire la configuration, collecter les faits locaux et formuler le diagnostic | BootClue |
| Corriger un fichier, lancer Docker ou démarrer le service | Développeur |

Dès l’installation, le CLI fonctionne sans compte, configuration globale ni serveur BootClue. Il ne modifie aucun fichier du projet, ne démarre et n’arrête aucun service et ne demande aucun secret supplémentaire.

## 4. Contrat de la CLI

```text
bootclue check [--config <path>] [--json] [--strict]
bootclue --help
bootclue --version
```

- Le CLI part du répertoire courant. Par défaut, il lit `bootclue.config.json` dans ce répertoire. Un chemin relatif passé à `--config` est résolu depuis le répertoire courant. Les chemins déclarés dans le JSON sont résolus depuis le dossier de ce fichier.
- `--json` écrit un unique objet JSON sur stdout pour un appel reconnu à `check`, y compris en cas de configuration invalide ou d’erreur interne. Les erreurs de syntaxe de commande utilisent stderr. L’aide et la version utilisent stdout.
- `--strict` donne un code de sortie non nul si un avertissement subsiste. La sévérité du diagnostic reste `warning`.
- Une exécution saine produit une seule ligne de synthèse par défaut. Les exécutions dégradées affichent le minimum de contexte nécessaire pour agir. Le texte et les identifiants du CLI sont en anglais à la v0.1. Le README peut inclure un guide rapide en français.

| Code | Résultat |
|---|---|
| `0` | Vérifications terminées avec succès, ou uniquement des avertissements en mode normal |
| `1` | Au moins un problème bloquant, ou un avertissement avec `--strict` |
| `2` | Usage invalide, fichier de configuration absent ou invalide, fichier d’environnement illisible, erreur interne |

Le démarrage via `predev` est bloqué pour une erreur confirmée. Une vérification indisponible ou indéterminée produit un avertissement en mode normal. La sortie doit indiquer explicitement les contrôles qui ont été ignorés et leur raison.

### Configuration v1

```json
{
  "version": 1,
  "envFile": ".env",
  "requiredEnv": ["JWT_SECRET"],
  "postgres": {
    "urlEnv": "DATABASE_URL",
    "composeFile": "compose.yaml",
    "service": "db",
    "containerPort": 5432
  }
}
```

- `version` vaut `1`. `envFile` vaut `.env` par défaut. `requiredEnv` vaut un tableau vide par défaut.
- `postgres`, `composeFile` et `service` sont obligatoires. `urlEnv` vaut `DATABASE_URL` et `containerPort` vaut `5432` par défaut. La variable désignée par `urlEnv` est automatiquement requise. Dédupliquer les noms de variables.
- Valider le schéma au démarrage. Rejeter les champs inconnus, noms de variables invalides, chemins vides et ports hors de l’intervalle 1–65535. Restreindre le nom du service aux caractères alphanumériques, points, tirets et underscores, en commençant par un caractère alphanumérique.
- Le fichier Compose est explicite. Un fichier Compose configuré qui n’existe pas est une erreur de configuration. L’absence du fichier d’environnement est autorisée et laisse les variables du processus disponibles. Un fichier présent mais illisible est une erreur.
- La valeur du processus l’emporte sur celle du fichier, même si elle est vide. Une valeur vide ou composée d’espaces est considérée comme manquante. Prendre en charge le format dotenv standard. La substitution entre variables et le chargement multi-fichiers sont hors périmètre.
- Charger dotenv dans un objet propre au contrôle. Préserver `process.env`. Laisser Docker Compose gérer son propre environnement avec le dossier du fichier Compose comme répertoire de travail.

## 5. Vérifications et règles de décision

### 5.1 Variables et URL PostgreSQL

1. Rapporter toutes les variables requises manquantes. N’afficher que leurs noms.
2. Analyser la variable PostgreSQL avec une API URL standard et exiger un hôte. Accepter `postgres://` et `postgresql://`, avec le port `5432` par défaut.
3. Limiter les connexions de test à `localhost`, `127.0.0.1` et `::1`. Une URL PostgreSQL distante déclenche un avertissement de cible non prise en charge et aucun test réseau. Ne pas rejeter une URL uniquement parce que ses identifiants sont absents. Le test de la connexion authentifiée est hors périmètre.
4. Si l’URL est inutilisable, expliquer le blocage de la vérification TCP. Les contrôles Compose indépendants peuvent encore s’exécuter pour signaler plusieurs erreurs lors d’un même démarrage.

### 5.2 Service Docker Compose et port hôte

- Utiliser Docker Compose v2 comme source des faits. Avant toute interrogation du daemon, vérifier avec les métadonnées locales de Docker que le contexte actif ou le paramètre effectif `DOCKER_HOST` vise le moteur local. Ignorer la lecture du service avec un avertissement si l’endpoint est distant ou indéterminé. Exécuter `docker compose -f <fichier> ps --all --format json <service>`, puis interroger `docker compose -f <fichier> port <service> <port-interne>` lorsque le service tourne et que sa topologie est prise en charge.
- Tolérer les deux représentations JSON courantes du résultat de `ps` si les fixtures de compatibilité les couvrent, à savoir tableau JSON et objets JSON séparés par des retours à la ligne. Une sortie vide réussie correspond à l’absence de conteneurs retournés. Un retour d’erreur ou une sortie non reconnue ne prouve pas l’absence du service.
- Distinguer service actif, en démarrage et arrêté ou absent. En cas de service clairement arrêté ou non créé, indiquer `docker compose up -d <service>` avec le bon fichier Compose si nécessaire. Un état transitoire produit un avertissement et indique de relancer le check après le démarrage.
- Si Docker ou Compose est indisponible, si la commande expire, si la sortie est ambiguë ou si plusieurs répliques sont détectées, produire un avertissement concis. Ne pas déduire une panne de PostgreSQL à partir de cette seule information.
- Reconnaître les sorties de mapping IPv4 et IPv6 documentées ou observées. Signaler un port incohérent uniquement lorsque les mappings utilisables depuis le loopback de la machine donnent une conclusion certaine. Plusieurs lignes IPv4 et IPv6 peuvent annoncer le même port. Un mapping ambigu, non compatible ou absent sans preuve suffisante produit un avertissement, sans suggérer un port au hasard.
- Utiliser uniquement les données nécessaires au diagnostic, comme le port observé. Garder le contenu brut des fichiers et les détails de Docker hors du rapport public.

### 5.3 Connexion TCP

- Vérifier qu’un socket TCP s’ouvre à l’hôte et au port effectifs de l’URL. Utiliser un délai maximal d’une seconde et fermer le socket dans tous les chemins d’exécution.
- Si Compose confirme un service arrêté ou un port incohérent, ne pas lancer de sonde redondante vers l’adresse erronée.
- Si Compose est indisponible et l’URL locale valide, exécuter la sonde TCP indépendamment. Une sonde réussie indique seulement qu’un port répond. Le rapport conserve l’avertissement indiquant que l’identité du service Compose n’a pas été vérifiée.
- Si la connexion est refusée ou expire avec un service confirmé en cours de démarrage, conserver le diagnostic transitoire. Dans les autres cas, rapporter le résultat TCP observé, avec un message sur le port inaccessible et une prochaine action sans attribuer de cause non démontrée.

### 5.4 Identifiants des diagnostics

| Code stable | Sévérité initiale | Cas |
|---|---|---|
| `CONFIG_INVALID` | error | Configuration invalide, manquante ou dépendance locale de configuration illisible |
| `INTERNAL_ERROR` | error | Échec imprévu avec message public générique |
| `ENV_MISSING` | error | Variable requise vide ou absente |
| `POSTGRES_URL_INVALID` | error | URL invalide ou protocole incompatible |
| `POSTGRES_TARGET_UNSUPPORTED` | warning | Host en dehors du loopback pris en charge |
| `COMPOSE_UNAVAILABLE` | warning | Binaire, plugin ou daemon indisponible, commande expirée ou sortie inexploitable |
| `COMPOSE_SERVICE_NOT_RUNNING` | error | État arrêté ou absence d’un conteneur après une réponse Compose valable |
| `COMPOSE_SERVICE_STARTING` | warning | État transitoire confirmé |
| `COMPOSE_MAPPING_UNKNOWN` | warning | Publication du port ou topologie non confirmée |
| `POSTGRES_PORT_MISMATCH` | error | Port public confirmé différent du port utilisé par l’application |
| `POSTGRES_TCP_UNREACHABLE` | error | Sonde locale refusée ou expirée hors démarrage confirmé |

Des raisons courtes et stables peuvent préciser les variations d’un même code. Pour les problèmes confirmés, le message doit citer la variable ou le service concerné et proposer une action exacte.

### 5.5 Rapport JSON

```json
{
  "schemaVersion": 1,
  "status": "fail",
  "exitCode": 1,
  "checks": {
    "environment": "pass",
    "compose": "fail",
    "postgresTcp": "skipped"
  },
  "diagnostics": [
    {
      "code": "POSTGRES_PORT_MISMATCH",
      "severity": "error",
      "message": "DATABASE_URL uses host port 5432, but db publishes port 5433.",
      "hint": "Set the host port in DATABASE_URL to 5433.",
      "source": ".env"
    }
  ]
}
```

Statuts du rapport : `pass`, `warn`, `fail`, `error`. Statuts de contrôle : `pass`, `warn`, `fail`, `skipped`. Ajouter un champ `skippedReasons` indexé par nom de contrôle si un contrôle est ignoré. Le champ `source` est facultatif et correspond à la provenance réelle, par exemple `.env` ou `process environment`. Quand `--strict` fait échouer une exécution avec avertissements, le rapport est `fail` et la sévérité de ceux-ci reste `warning`. Le rapport et son code de sortie doivent rester cohérents.

## 6. Architecture et qualité

- TypeScript, Node.js 22 et 24 dans la matrice de test, ESM, npm et lockfile versionné. Utiliser une solution simple pour compiler le CLI et exécuter les tests. Vitest est un choix adapté. Limiter les dépendances d’exécution.
- Séparer la CLI, le chargement de configuration, la lecture de l’environnement, le client Compose, la sonde TCP, les règles de diagnostic et le formatage. Intégrer le tout dans un seul package. Dégager des points d’injection pour le runner de commandes et le réseau afin de tester les règles sans Docker Desktop.
- Employer `spawn` ou `execFile` avec un tableau d’arguments et sans shell. Borner le délai et la quantité de sortie de chaque commande. Libérer les ressources après une expiration. Viser un résultat en moins de deux secondes lorsque Docker répond normalement. Utiliser un budget maximal de six secondes pour l’inspection du contexte, les commandes Compose et la sonde combinées. Si le budget expire avant une sonde, indiquer que cette vérification a été ignorée.
- Ne jamais afficher les valeurs de variables, l’URL brute, les identifiants, les valeurs de paramètres d’URL ou les sorties Docker brutes. Générer les messages à partir de champs autorisés. Prévoir des tests qui placent des secrets dans les entrées et dans stderr de Docker.
- Exécuter les tests unitaires et les tests de CLI sur Linux et Windows. Vérifier le scénario Compose de référence sur Linux avec Docker disponible. Documenter le parcours macOS, puis annoncer un support validé après un essai réel.
- Aucun accès à un service distant depuis le CLI. Les interactions autorisées se limitent au Docker local déclaré et à la sonde TCP loopback. Télémétrie absente. Aucun changement effectué lors de l’installation ou de l’exécution.

## 7. Recette de la v0.1

| Scénario | Résultat attendu |
|---|---|
| Config valide, base active et port joignable | Synthèse de succès et sortie `0` |
| Le shell et `.env` définissent des valeurs différentes | Le shell gagne, y compris si sa valeur est vide |
| Plusieurs variables requises manquent | Un diagnostic par variable, aucune valeur affichée et sortie `1` |
| URL invalide ou hôte externe | URL invalide : sortie `1`. Hôte externe : avertissement et aucune sonde vers cet hôte |
| Base publiée sur `5433`, application configurée sur `5432` | Port `5433` proposé uniquement si Compose le confirme, sortie `1` |
| Service arrêté ou projet Compose encore non démarré | Service identifié et action proposée, sortie `1` |
| Service en démarrage confirmé | Avertissement, sortie `0` en mode normal et `1` avec `--strict` |
| Docker indisponible, mais port TCP joignable | Avertissement Compose conservé et aucune affirmation sur l’identité de PostgreSQL |
| Socket refusé ou délai dépassé hors démarrage confirmé | Diagnostic TCP, sortie `1` |
| Configuration absente ou JSON invalide | Message exploitable, sortie `2`. Un seul document valide avec `check --json` |
| Secrets dans l’URL, `.env` ou stderr de Docker | Aucun secret dans la sortie texte, JSON ou stderr du CLI |
| Groupe de tests simulés hors Docker | Tests reproductibles, incluant expiration, sortie vide, IPv4 et IPv6 |
| Installation du tarball dans un projet neuf | Le binaire s’exécute et le test de fumée couvre succès et blocage via `npm run dev` |

Le scénario Compose réel démarre PostgreSQL pour le projet de démonstration uniquement. Tester un port hôte différent du port interne, puis arrêter le service pour vérifier la qualité des diagnostics. Les tests traitent une simple connexion TCP comme un signal distinct de l’authentification de la base.

## 8. Livrables et distribution

- CLI compilée dans `dist/`, exposée via le champ npm `bin` avec un shebang Node. Fournir `engines.node`, la liste de fichiers à distribuer et les métadonnées du package. Prévoir des scripts `build`, `typecheck` et `test`.
- README d’installation et de configuration, exemple `examples/node-postgres/` avec un fichier Compose, un `.env.example` sans vrais secrets et une démonstration du scénario de port incohérent.
- Tests, CI de vérification, licence MIT proposée et notes de version pour la v0.1.
- Critère de distribution : inspecter `npm pack --dry-run`, créer le tarball, puis l’installer dans un projet de test séparé pour vérifier les fichiers publiables et le lancement de l’exécutable. Contrôler qu’aucun fichier d’environnement local ni fichier de développement superflu ne se retrouve dans le tarball.
- Publication npm et création de release GitHub à valider séparément par le mainteneur. Une fois le nom retenu, vérifier sa disponibilité sur le registre officiel avant la publication. Un seul résultat `npm view` ne réserve aucun nom.

## 9. Plan de livraison pour Codex

| Phase | Travail attendu | Vérification de fin de phase |
|---|---|---|
| **1. Socle** | Initialiser le package si le dépôt est vide. Livrer la CLI, le contrat JSON, la validation de la configuration et le contrôle des variables. Les contrôles à venir apparaissent comme ignorés avec une raison explicite. | Build, types, tests et vérification de `--help`, `--version`, `check` et `check --json`. |
| **2. Diagnostic** | Intégrer le client Docker Compose, la sonde TCP, les délais et les diagnostics. Ajouter l’exemple et tester les scénarios simulés et réels. | Rejouer le port incohérent, le service arrêté et le chemin sain. Tester `predev` dans le projet d’exemple. |
| **3. Distribution** | Documenter l’installation et le dépannage, compléter la CI et la licence, puis vérifier le tarball. | Installer le tarball dans un projet vierge. Fournir les commandes exécutées, les résultats et les éventuels tests non exécutés. |

Une phase est terminée quand les commandes de vérification ont été essayées et que les résultats sont indiqués. Si Docker est absent dans l’environnement d’implémentation, exécuter les tests simulés et signaler le scénario Compose réel comme restant à vérifier avant publication.

## 10. Validation auprès des premiers utilisateurs

Brancher la version locale sur PulseChat ou un projet équivalent, puis demander à trois développeurs qui utilisent Node.js et PostgreSQL via Compose d’essayer le package. Mesurer combien gardent le contrôle dans `predev` et relever les incidents pour lesquels la prochaine action est devenue évidente. Un premier objectif est que deux équipes ou développeurs le gardent après une semaine et qu’au moins un rapporte un incident réel diagnostiqué par BootClue. Les retours de ces utilisateurs guident les prochains moteurs de base ou configurations Compose à prendre en charge.

## Références techniques

- [Scripts de cycle de vie npm](https://docs.npmjs.com/cli/using-npm/scripts/)
- [Docker Compose ps](https://docs.docker.com/reference/cli/docker/compose/ps/)
- [Docker Compose port](https://docs.docker.com/reference/cli/docker/compose/port/)
- [npm pack](https://docs.npmjs.com/cli/pack/)
