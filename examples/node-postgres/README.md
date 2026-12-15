# Démonstration Node.js et PostgreSQL

Depuis `examples/node-postgres`, installez la version publique avec `npm install --save-dev bootclue`.

1. Copiez `.env.example` vers `.env`. Utilisez `cp .env.example .env` sous Bash ou `Copy-Item .env.example .env` sous PowerShell. Vérifiez que votre shell ne définit pas déjà `DATABASE_URL`.
2. Lancez `docker compose up -d --wait db` pour démarrer le service d’exemple.
3. Lancez `npm run dev`. Le script `predev` exécute BootClue. Il doit signaler `POSTGRES_PORT_MISMATCH` et bloquer le lancement.
4. Remplacez le port `5432` par `5433` dans `DATABASE_URL` et relancez `npm run dev`. Le lancement doit réussir.
5. Exécutez `docker compose stop db`, puis `npm run dev`. BootClue doit signaler `COMPOSE_SERVICE_NOT_RUNNING` et bloquer le lancement.

Exécutez `docker compose down` pour retirer les conteneurs de l’exemple.

Pour tester une modification locale de BootClue, exécutez `npm ci` puis `npm pack` à la racine du dépôt. Dans `examples/node-postgres`, installez l’archive avec `npm install --no-save --package-lock=false ../../bootclue-0.1.0.tgz`.
