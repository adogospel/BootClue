# BootClue

BootClue vérifie que les prérequis d’un projet Node.js sont réunis avant `npm run dev`. Il signale les variables manquantes, vérifie le service PostgreSQL dans Docker Compose et compare le port publié au port utilisé par l’application. Les vérifications s’exécutent en lecture seule sur la machine locale.

## Installation

Utilisez Node.js 22 ou 24 et un moteur Docker local doté de Docker Compose. Depuis le dossier de votre projet Node.js, installez BootClue comme dépendance de développement.

```sh
npm install --save-dev bootclue
npm exec -- bootclue --version
```

`npm install bootclue` fonctionne aussi si vous voulez inclure BootClue dans les dépendances de production. Le même package du registre npm est accessible avec `pnpm add -D bootclue`, `yarn add -D bootclue` ou `bun add -d bootclue`.

## Essayer une version locale

Pour tester une modification du code source, exécutez `npm ci` puis `npm pack` depuis le dépôt BootClue. Dans votre projet de test, installez l’archive produite avec son chemin réel.

```sh
npm install --save-dev /chemin/vers/bootclue/bootclue-0.1.0.tgz
```

## Configuration

Créez `bootclue.config.json` à côté du `package.json` de votre projet et adaptez le service aux noms de votre fichier Compose.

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

| Champ | Rôle |
| --- | --- |
| `version` | Version obligatoire du format, actuellement `1`. |
| `envFile` | Fichier dotenv facultatif, `.env` par défaut. |
| `requiredEnv` | Variables requises en plus de l’URL PostgreSQL, liste vide par défaut. |
| `postgres.composeFile` | Chemin obligatoire d’un fichier Compose existant. |
| `postgres.service` | Nom obligatoire du service PostgreSQL dans Compose. |
| `postgres.urlEnv` | Variable de connexion, `DATABASE_URL` par défaut. Elle est toujours requise. |
| `postgres.containerPort` | Port interne du conteneur, `5432` par défaut. |

Les chemins du JSON sont relatifs à son dossier. Une variable exportée dans le shell a priorité sur le fichier dotenv, y compris si sa valeur est vide. Utilisez une URL `postgres://` ou `postgresql://` avec `localhost`, `127.0.0.1` ou `[::1]` et le port publié sur l’hôte.

Dans le `package.json` de votre projet, ajoutez `"predev": "bootclue check"` dans `scripts`. Si `predev` contient déjà une commande, conservez-la en la chaînant après `bootclue check &&`, par exemple `"predev": "bootclue check && npm run prepare:dev"`. npm exécute ce script à chaque `npm run dev`.

```sh
npm run dev
npm exec -- bootclue check
npm exec -- bootclue check --config ./config/bootclue.json --json --strict
```

| Code de sortie | Signification |
| --- | --- |
| `0` | Contrôles réussis ou avertissements en mode normal. |
| `1` | Problème bloquant, ou avertissement avec `--strict`. |
| `2` | Usage invalide, problème de configuration ou erreur interne. |

`--json` produit un objet `schemaVersion: 1` avec les statuts, les diagnostics et, le cas échéant, les raisons des contrôles ignorés. Le CLI affiche les noms des variables requises et masque leurs valeurs.

## Dépannage

| Diagnostic | Action |
| --- | --- |
| `CONFIG_INVALID` | Vérifiez le JSON, les champs obligatoires et les chemins des fichiers référencés. |
| `INTERNAL_ERROR` | Relancez le contrôle et signalez le code du diagnostic s’il persiste. |
| `ENV_MISSING`, `POSTGRES_URL_INVALID` | Vérifiez la variable indiquée dans le shell et dans le fichier dotenv. Contrôlez le protocole, l’hôte et le port de l’URL. |
| `POSTGRES_TARGET_UNSUPPORTED` | Utilisez une adresse de boucle locale pour diagnostiquer un PostgreSQL sur cette machine. |
| `COMPOSE_UNAVAILABLE` | Lancez votre moteur Docker local, vérifiez `docker compose version` et contrôlez le contexte actif et `DOCKER_HOST`. |
| `COMPOSE_SERVICE_NOT_RUNNING` | Depuis le dossier du fichier Compose, lancez la commande `docker compose -f … up -d …` indiquée par BootClue. |
| `COMPOSE_SERVICE_STARTING` | Attendez la fin du démarrage du service, puis relancez le contrôle. |
| `POSTGRES_PORT_MISMATCH` | Reportez le port hôte indiqué dans l’URL PostgreSQL effective. |
| `COMPOSE_MAPPING_UNKNOWN`, `POSTGRES_TCP_UNREACHABLE` | Comparez le port de l’URL à `docker compose -f compose.yaml port db 5432` en adaptant le fichier, le service et le port interne. Vérifiez que la publication est joignable sur la boucle locale. |

La sonde TCP vérifie l’ouverture d’un socket. L’authentification PostgreSQL et les migrations relèvent du démarrage de l’application.

## Exemple et vérification

- [Exemple Node.js et PostgreSQL](https://github.com/adogospel/BootClue/tree/main/examples/node-postgres) pour reproduire un port incohérent, un démarrage réussi et un service arrêté.
- `npm run typecheck` et `npm test` vérifient les types, la CLI et les diagnostics.
- `npm run smoke:package` inspecte le contenu de `npm pack --dry-run`, crée le tarball et teste le binaire npm et le cycle `predev` dans un projet temporaire.
- La CI couvre Windows et Linux avec Node.js 22 et 24 et exécute le scénario Docker Compose sur Linux. Sur macOS, installez et démarrez Docker Desktop, vérifiez `docker compose version` et suivez le guide de l’exemple. macOS reste à valider sur une machine réelle.

Licence MIT. Consultez les [notes de version](CHANGELOG.md).
