# Démonstration Node.js et PostgreSQL

Compilez BootClue avec `npm run build` depuis la racine du dépôt. Exécutez ensuite les commandes suivantes depuis `examples/node-postgres`.

1. Copiez `.env.example` vers `.env`. Vérifiez que votre shell ne définit pas déjà `DATABASE_URL`.
2. Lancez `docker compose up -d --wait db` pour démarrer le service d’exemple.
3. Lancez `npm run dev`. Le script `predev` exécute BootClue. Il doit signaler `POSTGRES_PORT_MISMATCH` et bloquer le lancement.
4. Remplacez le port `5432` par `5433` dans `DATABASE_URL` et relancez `npm run dev`. Le lancement doit réussir.
5. Exécutez `docker compose stop db`, puis `npm run dev`. BootClue doit signaler `COMPOSE_SERVICE_NOT_RUNNING` et bloquer le lancement.

Exécutez `docker compose down` pour retirer les conteneurs de l’exemple.
