# Notes de version

## 0.1.0

- `bootclue check` valide les variables d’environnement et l’URL PostgreSQL.
- Le CLI vérifie l’état du service Docker Compose local, le port publié et l’ouverture d’une connexion TCP sur la boucle locale.
- Les rapports texte et JSON indiquent les problèmes détectés, les actions de correction et les raisons des contrôles ignorés.
- L’intégration npm `predev` bloque le démarrage sur une erreur confirmée. L’option `--strict` étend ce comportement aux avertissements.
- Le package cible Node.js 22 et 24 et inclut un guide d’installation et de dépannage.
