# QUANT-SPORTS TERMINAL

Terminal d'analyse de paris sportifs : football, tennis, NBA, NHL, sur 7 jours.

```
frontend/                      React 19 + TypeScript + Tailwind 4 + Lucide, compilé par Vite
  src/engine/engine.ts         moteur : projections, probabilités, value, confiance
  src/engine/tennis.ts         chaîne de Markov point > jeu > set > match
  src/data/demo.ts             données simulées, joueurs fictifs
  src/components/              Ticker, Sidebar, Grid, Drawer, OddsChart
  public/data/matches.json     écrit chaque matin par le backend (absent = mode démo)
.github/workflows/             robot quotidien et publication sur GitHub Pages
backend/
  run_daily.py                 script lancé chaque matin
  providers.py                 The Odds API, ESPN, NHL, TennisMyLife (API-Sports et API-Tennis en option)
  quant.sqlite3                créé et mis à jour par le robot : cache, historique des cotes, quotas
  engine.py                    même moteur en Python, parité vérifiée par les tests
  common.py                    cache SQLite, client HTTP, rapprochement des noms
```

Le backend écrit les données brutes normalisées, l'interface refait le calcul dans le navigateur.
C'est ce qui permet aux curseurs d'agir instantanément.

## Mise en ligne

Hébergement et robot quotidien gratuits sur GitHub : suivre [DEPLOIEMENT.md](DEPLOIEMENT.md).

## Lancer en local

```bash
cd frontend && npm install && npm run dev        # http://localhost:5173, en mode démo

cd ../backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env                             # puis renseigner THE_ODDS_API_KEY
.venv/bin/python run_daily.py
```

Le compteur de crédits est dans `backend/quant.sqlite3`. Un lancement local et le robot GitHub ont chacun
leur copie : pour ne pas dépenser deux fois dans la journée, faire `git pull` avant de lancer en local.

## Sources et quotas

| Source | Sert à | Clé | Limite respectée |
|---|---|---|---|
| The Odds API | cotes | obligatoire | 15 crédits par jour, 480 par mois |
| ESPN | football, NBA, blessures NBA et NHL | non | aucune annoncée, non documentée officiellement |
| api-web.nhle.com | NHL | non | aucune annoncée, non documentée officiellement |
| TennisMyLife | ATP et WTA | non | usage personnel et non commercial |
| API-Sports | football, NBA | facultative | 95 requêtes par jour ; l'offre gratuite refuse la saison en cours |
| API-Tennis | tennis | facultative, payante | |

- **Priorités** : la liste `PRIORITY` en haut de `run_daily.py`. Une compétition sans match dans les 7 jours ne coûte rien.
- **Relance le même jour** : les cotes déjà reçues sont réutilisées, aucun crédit n'est consommé.
- **API-Sports** : le script l'essaie en premier (une requête par sport). Si votre offre refuse la saison, ESPN prend le relais. Avec une offre payante, vous récupérez les vrais xG et les blessures football sans rien changer.

## Le calcul

1. **Forme** : 5 derniers matchs à 60 %, 10 précédents à 40 %, puis régression vers la moyenne de la ligue.
2. **Projection**
   - Football : Poisson sur les xG (80 % xG, 20 % buts), correction de Dixon-Coles. Avec ESPN, l'xG est estimé : 0,26 par tir cadré + 0,02 par autre tir.
   - Tennis : points au service et au retour, balles de break, surface, puis chaîne de Markov.
   - NBA : ratings × pace, 15 % d'eFG%, loi normale sur la marge et le total.
   - NHL : tirs, buts, Corsi/Fenwick, gardien, unités spéciales, puis Poisson.
3. **Contexte** : back-to-back, repos court, voyages, matchs au set décisif, absences.
4. **Marché** : probabilité consensuelle des bookmakers, marge retirée.
5. **Algo** = crédit × modèle + (1 − crédit) × marché. **EV** = algo × cote − 1.
6. **Confiance** = 55 points de probabilité + 25 de stabilité des données + 20 d'accord avec le marché − incertitudes.

## À savoir avant de s'en servir

- Les coefficients (fatigue, impact des absents, écarts-types) sont des valeurs de départ raisonnables, **pas des valeurs calibrées**.
- Face à un bookmaker, une forte value signale le plus souvent une information que le modèle n'a pas. D'où l'étiquette « À vérifier » au-delà de 12 % d'EV.
- `run_daily.py --evaluate` compare modèle et marché sur les matchs terminés. Tant que le modèle ne fait pas mieux sur plusieurs centaines de paris, ses signaux n'ont pas de valeur prouvée.
- Le gardien NHL est « probable » sauf saisie dans `overrides.json` : l'API de la NHL n'annonce pas les titulaires.

- Football gratuit : pas de liste de blessés. Saisir les forfaits importants dans `backend/overrides.json` (modèle : `overrides.example.json`).
- Dépôt et site sont publics. Ne pas republier les données brutes ni en faire un usage commercial sans relire les conditions de chaque source.

## Tests

```bash
cd backend && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest
cd frontend && npm run typecheck
# Après une modification du moteur : npm run export:demo, puis pytest
```

Réservé aux plus de 18 ans. Joueurs Info Service : 09 74 75 13 13.
