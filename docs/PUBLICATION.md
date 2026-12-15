# Publier BootClue

## Première version publique

Utilisez Node.js 24 et un compte npm habilité à publier. Lancez les commandes depuis un checkout du commit à livrer, après la réussite de la CI. La commande `npm view` permet de vérifier si un package figure déjà au registre.

```sh
npm view bootclue version --registry https://registry.npmjs.org/
npm ci
npm run typecheck
npm test
npm run smoke:package
npm login --registry https://registry.npmjs.org/
npm publish ./bootclue-0.1.0.tgz --access public --registry https://registry.npmjs.org/
```

Le test de distribution liste les fichiers de l’archive, installe cette archive dans un projet temporaire et vérifie le binaire ainsi que `predev`. Publiez l’archive issue de ce test.

Depuis un projet vierge, vérifiez ensuite l’installation publique.

```sh
npm install bootclue --registry https://registry.npmjs.org/
npm exec --no -- bootclue --version
```

Créez la release GitHub `v0.1.0` depuis le commit publié, avec les notes du changelog. Joignez `bootclue-0.1.0.tgz` pour proposer un téléchargement direct.

## Versions suivantes

1. Dans les paramètres du [package npm](https://www.npmjs.com/package/bootclue/access), configurez GitHub Actions comme éditeur de confiance pour `adogospel/BootClue` et le fichier `publish.yml`. Autorisez l’action `npm publish`. [Documentation npm sur OIDC](https://docs.npmjs.com/trusted-publishers/)
2. Mettez à jour la version de `package.json` et `package-lock.json` avec `npm version <version> --no-git-tag-version`, puis complétez le changelog et attendez la réussite de la CI sur le commit de version.
3. Publiez le tag `v<version>` et lancez le workflow **Publish to npm** sur ce tag. Le workflow vérifie la version, exécute les tests et publie l’archive testée.
4. Vérifiez l’installation depuis npm, puis publiez la release GitHub du même tag.
