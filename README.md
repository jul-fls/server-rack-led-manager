# Racklight · Server Rack LED Manager

Nouveau : alertes par appareil, état réseau, sélection multiple, fiches enrichies et maintenance manuelle persistante. **[Guide monitoring, API Swagger, agent et NetBox](docs/operations.md)**.

Le bouton **+ Équipement** ajoute un appareil. Depuis un bloc, **Modifier cet équipement** permet de changer le nom, le type, les unités occupées et le côté éclairé, ou de supprimer l’appareil après confirmation. Les changements sont persistants et appliqués sans redémarrage.

Cliquez sur le bloc d’un équipement dans la baie pour choisir sa couleur et utiliser **Éclairer** ou **Repérer**. La recherche met en évidence les appareils correspondants directement dans la baie ; les graduations U gardent la sélection manuelle et Maj + clic.

Tableau de bord local pour une baie équipée d’un ruban WLED : sélection des unités sur la baie, plages U, recherche d’équipements, couleurs favorites, repérage et calibration. Interface française responsive, sans CDN, police distante ni service cloud.

## Démarrer en local

Node.js 20 minimum (Node 24 utilisé par Docker et la CI).

```sh
npm ci
cp .env.example .env
# Adapter WLED_API_URL dans .env
npm start
```

Ouvrir http://localhost:3000. Tests sans ruban réel : `npm test`.

## WLED et Home Assistant

L’intégration WLED native de Home Assistant reste en place. Racklight commande directement le même appareil, et affiche ses changements par un WebSocket partagé entre tous les tableaux de bord. Un repli HTTP toutes les 10 secondes actualise marche/arrêt, luminosité et preset si le WebSocket est indisponible.

- Les commandes ciblées réutilisent les **IDs et limites des segments existants**. Aucun segment n’est créé, supprimé ou redimensionné ; les index physiques sont convertis en index relatifs au segment.
- La luminosité globale n’est pas écrasée par une commande de couleur. Si le ruban est éteint, son réveil précède l’envoi des pixels.
- Les écritures sont sérialisées et découpées en petits lots pour le contrôleur.
- Le contrôle LED par LED **fige l’effet du segment dans WLED**. Le bouton **Rendre la main à Home Assistant** libère les segments (`frz: false`). Il ne restaure pas un preset antérieur : activez ensuite le preset souhaité dans WLED ou HA.
- Le repérage et le balayage sont annulables. L’état WLED est comparé entre les étapes : une modification externe détectée interrompt la séquence. Ce contrôle reste coopératif : une commande HA arrivée pendant une écriture peut croiser celle-ci, WLED n’offrant pas de verrou entre clients.
- En fin normale d’animation, les effets sont libérés et les états marche/arrêt initiaux sont rétablis. L’animation ne restaure pas une ancienne image de pixels. Si elle est interrompue par une commande externe ou une panne, aucun ancien état n’est réappliqué ; utilisez la libération si nécessaire.

Pour le contrôle ciblé, les segments WLED doivent être linéaires, sans groupement, espacement, offset, miroir, inversion interne ou matrice 2D. L’inversion physique se configure dans `led_strip_config.json`. Les configurations non prises en charge sont refusées avant la première écriture. Les presets et commandes globales restent disponibles.

L’aperçu décode les trames Peek RGB avec leur en-tête ; sans trame valide, les LEDs sont neutres. Les grandes installations peuvent avoir un aperçu sous-échantillonné. WLED n’envoie le flux Peek qu’à un client à la fois : l’ouvrir dans l’interface WLED peut suspendre l’aperçu Racklight. Les états et commandes continuent de fonctionner.

Exemples pour déclencher un repérage depuis HA : [examples/home-assistant.yaml](examples/home-assistant.yaml). Adapter l’adresse du serveur, l’ID d’équipement et l’entité WLED. Les presets WLED existants sont accessibles par numéro dans le tableau de bord et par l’intégration native HA.

Références : [API JSON WLED](https://kno.wled.ge/interfaces/json-api/), [WebSocket et Peek WLED](https://kno.wled.ge/interfaces/websocket/), [intégration WLED Home Assistant](https://www.home-assistant.io/integrations/wled/).

## Personnalisation

Dans le panneau **Configuration de la baie**, cliquez sur **Exporter JSON** pour télécharger la configuration active sur votre ordinateur. Pour la remplacer, sélectionnez un fichier JSON local, vérifiez le résumé, puis cliquez sur **Appliquer la configuration**. Les unités, équipements et mappings sont mis à jour immédiatement, sans redémarrage ni commande au ruban. Un import est refusé pendant une animation : arrêtez-la d’abord.

La structure, les limites, les unités et les identifiants sont validés avant l’enregistrement. Un fichier invalide ou une erreur d’écriture conserve la configuration précédente. Taille maximale de la configuration complète : **128 Ko**. L’adresse `WLED_API_URL` imposée par le déploiement reste prioritaire sur `common.wled.ip` importé.

En installation locale, les imports modifient le fichier `LED_CONFIG_PATH` (`led_strip_config.json` par défaut). En Docker, ils sont enregistrés dans le volume nommé. Une modification manuelle du fichier hors de l’interface nécessite un redémarrage.

| Champ | Usage |
| --- | --- |
| `common.wled.ip` | Adresse WLED de secours si `WLED_API_URL` est absent |
| `common.rack_units_count` | Hauteur de la baie, 42 par défaut |
| `common.rack_unit_size` | Résolution du repère vertical virtuel, 3 par défaut |
| `common.<side>.length` | Nombre de LEDs du côté (`left`, `top`, `right`, `bottom`) |
| `common.<side>.start` | Index physique absolu de début, base 0 ; calculé après le côté précédent si absent |
| `common.<side>.reverse` | Inversion du câblage du côté |
| `common.<side>.calibration.offset` | Décalage local du repérage U, sans déplacement du début physique |
| `equipments[].id / name` | Identifiant stable pour l’API et nom affiché |
| `equipments[].rack_units` | Unités occupées, U1 en bas ; compatibilité historique avec les tableaux contenant U0 |
| `equipments[].side` | `left`, `right`, `both` ou tableau de côtés ; deux côtés par défaut |

Une couleur et les paramètres de repérage sont mémorisés dans le navigateur. Les tests de côté affichent le début en bleu, le milieu en vert et la fin en rouge. Deux unités peuvent partager un même pixel si la densité LED est inférieure à la résolution de la baie.

`WLED_API_URL` est la source commune HTTP/WebSocket. Les anciens paramètres `WLED_LAN_IP`, `WLED_WS_PORT`, `WLED_WS_PATH` restent pris en charge. `/api/status.states` représente uniquement la dernière écriture locale réussie ; `/api/wled` expose l’état réel du contrôleur.

## Docker et Portainer

Le Dockerfile contient trois étapes : dépendances de production, tests, exécution. Le runtime tourne sous l’utilisateur `node`, avec un healthcheck indépendant de la disponibilité du ruban.

`compose.yaml` utilise exclusivement **une image GHCR** ; il ne contient aucun `build:`.

```yaml
image: ghcr.io/jul-fls/server-rack-led-manager:${IMAGE_TAG:-latest}
```

Préparation sur l’hôte Docker / Portainer :

1. Aucun fichier à préparer sur l’hôte : Compose crée automatiquement le volume nommé `racklight-config` (préfixé par le nom de projet/stack). À sa première utilisation, Docker le remplit avec la configuration initiale fournie par l’image.
2. Créer une stack Docker Standalone avec le contenu de `compose.yaml`. Définir `WLED_API_URL`, `PORT` et éventuellement `BIND_ADDRESS` dans les variables de stack. Le réseau Docker doit pouvoir joindre le contrôleur WLED sur le LAN.
3. Laisser `IMAGE_TAG=latest` pour le premier démarrage, après publication de l’image. Le webhook utilisera ensuite un tag `sha-<commit complet>`.
4. Pour une image GHCR privée, ajouter le registre `ghcr.io` à Portainer avec un jeton ayant `read:packages`. Pour une image publique, aucun jeton de lecture n’est nécessaire.
5. Activer le webhook de **la stack** et copier son URL. Pour une stack issue de Git, activer le repull des images et le redéploiement forcé selon la version de Portainer.

Hors Portainer, avec un fichier `.env` adapté :

```sh
docker compose pull
docker compose up -d
```

La configuration est conservée dans `/app/data/led_strip_config.json` au sein du volume nommé, accessible en écriture pour les imports. Le reste du système de fichiers du conteneur est en lecture seule, sans capabilities et avec rotation des logs. Une mise à jour d’image ne remplace pas le contenu d’un volume existant. Ne supprimez pas le volume (`docker compose down -v`) si vous souhaitez garder vos réglages. Pour migrer une ancienne stack avec bind mount, sauvegardez son fichier JSON avant la mise à jour, puis importez-le depuis l’interface. L’API est destinée au réseau local ; pour un accès Internet, placer une authentification sur le reverse proxy.

## CI/CD GitHub Actions

Workflow : [.github/workflows/ci-cd.yml](.github/workflows/ci-cd.yml).

1. Chaque PR et push sur `master` / `main` : installation reproductible, tests avec faux WLED, validation Compose, construction de l’étape Docker de test, puis démarrage et smoke test du runtime.
2. Après succès sur une branche principale ou un tag `v*` : build multi-architecture **amd64 + arm64**, publication GHCR avec `GITHUB_TOKEN`, tags `sha-<commit>`, `latest` pour les branches principales et nom de tag pour les releases.
3. Après publication sur `master` / `main` : **POST au webhook Portainer**, avec `IMAGE_TAG=sha-<commit>` et `pullimage=true`. Aucune connexion SSH. Les exécutions de publication sont sérialisées.
4. Si `PRODUCTION_HEALTH_URL` est renseignée, le workflow attend que `/api/health` annonce exactement le commit déployé. Sinon, le succès confirme seulement l’acceptation du webhook, pas la fin du déploiement.

À définir dans l’environnement GitHub **production** :

| Type | Nom | Valeur |
| --- | --- | --- |
| Secret obligatoire | `PORTAINER_WEBHOOK_URL` | URL HTTP(S) du webhook de stack, conservée hors des logs |
| Variable facultative | `PRODUCTION_HEALTH_URL` | URL accessible par le runner vers `/api/health` |

Autoriser GitHub Actions à publier des packages. Le runner doit joindre Portainer et, pour la vérification, l’URL de santé ; si ces services sont uniquement sur le LAN, utiliser un runner adapté ou un accès réseau prévu à cet effet. Les webhooks de stack nécessitent une édition/version de Portainer proposant cette fonctionnalité.

Si le webhook répond `403` avec `error code: 1010` derrière Cloudflare, Browser Integrity Check peut rejeter le client HTTP par défaut. Le workflow envoie un `User-Agent` explicite `Racklight-GitHub-Actions/1.0`. En cas d’échec, il affiche le Ray ID Cloudflare et une classification de la réponse sans afficher l’URL secrète ni le corps brut. Voir [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/).

Un tag `v*` publie une image sans déploiement automatique. Un lancement manuel sur `master` / `main` rejoue la chaîne. Pour revenir en arrière, définir `IMAGE_TAG=sha-<ancien commit>` dans la stack et redéployer. Le webhook peut accepter des variables de stack selon la [documentation Portainer](https://docs.portainer.io/user/docker/stacks/webhooks).

Les modifications de code et le workflow ne sont appliqués au dépôt distant qu’après commit/push. Aucun secret ni déploiement réel n’est inclus dans le dépôt.

## API

Les routes historiques utiles sont conservées. Toutes les commandes suivantes sont des POST JSON.

| Route | Corps / fonction |
| --- | --- |
| `/api/rack-unit-u/20` | `{ "color": "#00ddaa" }` |
| `/api/rack-unit-u/range/12-16` | Couleur d’une plage |
| `/api/equipment/equip2` | Couleur d’un équipement selon ses côtés |
| Routes U / plage / équipement + `/blink` | `color`, `times` (1–20), `interval` (100–5000 ms) ; réponse 202 |
| `/api/led/left` | `{ "leds": [{ "index": 0, "color": "#ffffff" }] }` |
| `/api/reset`, `/api/clear` | Blanc / noir sur les LEDs configurées |
| `/api/wled/control` | `on`, `brightness` (1–255), `preset` (1–250) |
| `/api/wled/release` | Annule l’animation et libère les effets de tous les segments |
| `/api/animations/stop` | Annule l’animation et libère les effets |
| `/api/test/side/left` | Test de direction du côté |
| `/api/test/scan-u` | `from`, `to`, `times`, `interval` ; balayage descendant |

GET `/api/config` : téléchargement de la configuration active. POST `/api/config` : validation, enregistrement atomique et application à chaud du JSON complet.

GET `/api/status` : géométrie et équipements. GET `/api/wled` : état réel et animation active. GET `/api/health` : service vivant et révision déployée. WS `/api/wled-ws` : aperçu et état en lecture seule. Les erreurs sont retournées en JSON avec un statut HTTP non 2xx.

Les équipements peuvent être déplacés verticalement par glisser-déposer, en conservant leurs unités relatives, leur hauteur et leur côté. Sur mobile, utilisez la poignée ⠿ pour garder le défilement tactile ailleurs. Alt + flèche haut/bas déplace de 1U au clavier ; Échap annule un glissement. La nouvelle position est enregistrée automatiquement. Les limites, les collisions sur un même côté et les modifications concurrentes sont vérifiées avant sauvegarde.

Un déplacement horizontal choisit le côté : gauche, droite, ou les deux dans la zone centrale. L’aperçu indique le côté cible, enregistré avec la nouvelle position. Un geste vertical conserve le côté actuel ; les collisions sont vérifiées sur les côtés de destination.

Les poignées en haut et en bas de chaque bloc permettent de redimensionner sa plage en U. Le bord opposé et le côté restent fixes. La hauteur minimale est 1U ; les limites et collisions sont vérifiées avant sauvegarde. Les plages disjointes d’un équipement se redimensionnent séparément sans déplacer les autres plages. Échap annule le geste.
