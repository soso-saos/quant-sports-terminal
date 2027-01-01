# Mise en ligne sur GitHub, pas à pas

Résultat : un site à l'adresse `https://PSEUDO.github.io/quant-sports-terminal/`, mis à jour matin et soir, pour 0 €.

Il faut un compte GitHub, [Git](https://git-scm.com/downloads) et une clé [The Odds API](https://the-odds-api.com) (offre Free).
Remplacer `PSEUDO` par votre nom d'utilisateur GitHub.

## 1. Créer le dépôt

1. Ouvrir <https://github.com/new>.
2. *Repository name* : `quant-sports-terminal`
3. Choisir **Public**. GitHub Pages est réservé aux dépôts publics avec un compte gratuit.
4. Ne cocher ni README, ni .gitignore, ni licence. Cliquer sur **Create repository**.

## 2. Envoyer le projet

Dans un terminal, depuis le dossier où se trouve le zip décompressé :

```bash
cd quant-sports-terminal
git init -b main
git add .
git commit -m "Premier envoi"
git remote add origin https://github.com/PSEUDO/quant-sports-terminal.git
git push -u origin main
```

- Au `push`, une fenêtre du navigateur demande de se connecter à GitHub : accepter.
- Si Git demande qui vous êtes : `git config --global user.name "Votre nom"` et `git config --global user.email "votre@mail"`, puis refaire le commit.
- Si l'envoi est refusé avec le mot `workflow`, le jeton utilisé n'a pas le droit `workflow`. Le plus simple : installer [GitHub CLI](https://cli.github.com), puis `gh auth login -s workflow` et `gh auth setup-git`.

## 3. Ajouter les clés

Dans le dépôt : **Settings** > **Secrets and variables** > **Actions** > **New repository secret**.

| Name | Secret | |
|---|---|---|
| `THE_ODDS_API_KEY` | clé The Odds API | obligatoire |
| `API_SPORTS_KEY` | clé API-Sports | facultatif |
| `API_TENNIS_KEY` | clé API-Tennis | facultatif |

Les secrets ne sont lisibles par personne, même dans un dépôt public. Ne jamais écrire une clé dans un fichier.

## 4. Autoriser le robot à écrire

**Settings** > **Actions** > **General** > tout en bas, *Workflow permissions* > **Read and write permissions** > **Save**.

## 5. Activer GitHub Pages

**Settings** > **Pages** > *Build and deployment* > *Source* : **GitHub Actions**. Rien d'autre à enregistrer.

## 6. Premier lancement

1. Onglet **Actions**. Si un bouton vert demande d'activer les workflows, cliquer dessus.
2. À gauche, **Mise à jour et déploiement** > à droite, **Run workflow** > **Run workflow**.
3. Attendre que les étapes soient vertes. Le premier passage est le plus long, car il télécharge l'historique des équipes.
4. Ouvrir `https://PSEUDO.github.io/quant-sports-terminal/`. Le bandeau doit indiquer **Données réelles**.

Le résumé du passage (matchs, crédits consommés, alertes) s'affiche en bas de sa page dans l'onglet Actions.

## Ensuite

- **Chaque matin et chaque soir** : tout est automatique. Le passage du soir actualise les cotes NBA et NHL. GitHub démarre parfois les tâches planifiées avec du retard.
- **Heure d'été** : les horaires du robot sont en UTC, donc une heure plus tard à Paris à partir du 28 mars 2027. Pour garder la même heure, retirer 1 à chaque heure en haut de `.github/workflows/update-and-deploy.yml`.
- **Modifier le code** : le robot commite deux fois par jour, il faut donc récupérer ses commits d'abord.

```bash
git pull --rebase
git add .
git commit -m "Ma modification"
git push
```

Puis relancer le workflow à la main pour publier. Une relance dans les 6 heures ne coûte aucun crédit.

## En cas de problème

| Symptôme | Cause et solution |
|---|---|
| Le site affiche « Démo » | La collecte n'a rien produit. Lire l'étape « Collecter les données ». |
| `THE_ODDS_API_KEY manquante` | Nom du secret mal orthographié (étape 3). |
| `odds : HTTP 401` | Clé refusée : la recopier sans espace. |
| `Permission ... denied to github-actions[bot]` | Étape 4 oubliée. |
| `Failed to create deployment` ou erreur 404 à la mise en ligne | Étape 5 oubliée. |
| « Relais par la source gratuite » | Normal : l'offre gratuite d'API-Sports refuse la saison en cours, ESPN prend la suite. |
| Peu ou pas de tennis | Normal entre les grands tournois : The Odds API ne couvre que les principaux. |
