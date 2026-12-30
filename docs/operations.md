# Exploitation : maintenance, alertes et intégrations

## Depuis la baie

- **Sélection multiple** : activez le bouton, puis cliquez/touchez les blocs. Ctrl/Cmd + clic fonctionne aussi. Les commandes groupées respectent les côtés de chaque équipement (100 cibles maximum).
- **Fiche technique** : dans Modifier cet équipement, renseignez IP/hôte, administration, NetBox, modèle, numéro de série et notes. Ces données restent dans la configuration JSON exportable.
- **Maintenance** : depuis un bloc, ajoutez une note puis activez le mode. Il ne contient **aucun timer**. Il persiste après rechargement et redémarrage jusqu’au bouton Terminer ou à un PUT API avec `active: false`. Une remontée de métriques saines ne le termine jamais.
- Les points dans les blocs distinguent état inconnu, en ligne, hors ligne, maintenance, avertissement et critique. Le panneau Monitoring liste les alertes et les 200 derniers événements conservés.

## Sondes réseau

Dans la fiche, activer explicitement les sondes et fournir une IP ou un hôte. Cycle toutes les 30 s, au plus cinq sondes simultanées ; les cycles ne se chevauchent pas. Une erreur devient hors ligne après le nombre d’échecs configuré (3 par défaut) ; une sonde réussie rétablit l’état.

Choisir **Ping ICMP** ou **TCP** avec un port approprié au service. Un hôte peut bloquer ICMP tout en étant fonctionnel : le diagnostic ne prouve pas une panne physique. Le conteneur inclut `iputils` et Compose autorise les sockets ICMP datagrammes via `ping_group_range` sans ajouter de capability. Si le réseau/hôte bloque ICMP, utiliser TCP.

Seuls les équipements pour lesquels les sondes sont activées sont contactés. L’application ne découvre ni ne scanne automatiquement le réseau.

## Métriques système

Le ping ne mesure pas CPU, RAM, température, remplissage ou SMART. Ces données viennent d’un collecteur installé sur l’hôte, de Home Assistant ou d’un autre outil qui appelle l’API.

```json
{
  "metrics": {
    "online": true,
    "temperature": 58,
    "disk": 72,
    "ram": 65,
    "cpu": 15,
    "smartHealthy": true
  }
}
```

Envoyer cet objet en POST sur `/api/equipment/equip2/telemetry`. `observedAt` ISO 8601 est facultatif (date de réception par défaut). Les pourcentages sont entre 0 et 100 ; température en °C. Un échantillon ancien ou trop futur est refusé. Un échantillon remplace les valeurs affichées ; une métrique absente est inconnue et **ne résout pas une alerte antérieure**. Pour résoudre une alerte système, fournir une mesure saine fraîche.

Seuils par défaut, modifiables par appareil : température 80 °C, disque 90 %, RAM 90 %, CPU 95 %. Température/disque au seuil et SMART en défaut sont critiques ; RAM/CPU au seuil sont des avertissements. La télémétrie devient périmée après 300 s par défaut. Les alertes périmées sont recalculées à la lecture : l’interface les affiche sans attendre un nouvel échantillon. La donnée absente n’est jamais présentée comme une mesure à zéro.

### Collecteur fourni

Sur chaque serveur à surveiller (pas sur le contrôleur WLED) :

```sh
python -m pip install -r agents/requirements.txt
export RACKLIGHT_API_TOKEN='votre-cle-si-configuree'
python agents/host_agent.py --url http://racklight:3000 --equipment equip2 --interval 30 --mount /
```

`--once` envoie un échantillon puis quitte. Ajouter plusieurs `--mount` pour surveiller le remplissage le plus élevé. Ajouter `--smart-device /dev/sda` (répétable) pour SMART : `smartctl` doit être installé et le compte doit avoir les permissions de lecture appropriées. Un défaut sur un disque suffit à `smartHealthy: false` ; une lecture impossible produit une valeur inconnue, pas un faux OK. Sans psutil, seuls disque/SMART/online sont disponibles ; les capteurs de température dépendent de l’OS et du matériel. Lancer le collecteur via le superviseur de votre choix pour une surveillance continue.

Le collecteur du dépôt n’est pas automatiquement installé sur vos machines par le déploiement de Racklight.

## Alertes externes et Home Assistant

PUT `/api/equipment/equip2/alerts/disk-smart` :

```json
{"active":true,"severity":"critical","source":"home-assistant","message":"SMART en défaut"}
```

Même clé et même source pour la résolution :

```json
{"active":false,"source":"home-assistant"}
```

Les mises à jour d’une même clé/source ne dupliquent pas l’alerte. La source `monitor` est réservée au moteur interne. Adapter le package [Home Assistant](../examples/home-assistant-monitoring.yaml) et le secret `racklight_authorization`.

### LEDs et cohabitation WLED

Les alertes sont toujours visibles dans l’UI. Pour un signal physique, activer **Appliquer les alertes sur les LEDs** dans la fiche. À l’apparition/changement de gravité : trois clignotements sur l’équipement concerné, puis couleur fixe (ou couleur fixe seule selon le réglage). Critique : rouge ; avertissement : jaune. La maintenance manuelle applique l’ambre et prend la priorité sur la couleur des alertes, qui restent visibles dans l’UI.

Ces signaux sont déclenchés sur les changements d’état, **sans réécriture périodique forcée**. Une commande externe détectée interrompt le clignotement. Les modes restent mémorisés même si HA change ensuite l’éclairage. Un changement de position après application d’un indicateur peut nécessiter de désactiver/réactiver ce mode pour actualiser les pixels.

Comme tout contrôle de pixels WLED, les indicateurs figent les effets des segments concernés. Lorsque tous les indicateurs sont résolus, Racklight libère les effets. Plusieurs équipements peuvent partager un segment ou même un pixel : cette limite physique empêche l’isolation parfaite. Une animation déjà en cours reporte l’application d’un indicateur sous forme `ledError` ; il n’y a pas de boucle de rattrapage qui combat Home Assistant.

Un échec WLED n’annule pas l’enregistrement d’une maintenance/alerte. La réponse contient `ledError` pour le signaler. Le bouton Rendre la main libère les effets mais ne termine pas le mode maintenance dans le registre.

## API et Swagger

- `/api/docs/` : Swagger UI local, sans CDN, avec essais interactifs.
- `/api/openapi.json` : spécification OpenAPI 3.0.3 pour générateurs de clients et autres outils.
- `/api/equipment` et `/api/equipment/{id}` : inventaire enrichi et état opérationnel.
- `/api/operations` : synthèse et événements.
- `/api/equipment-actions` : sélection groupée (`ids`, `action: light|identify`, `color`, `times`, `interval`).
- PUT `/api/equipment/{id}/maintenance` : `active` booléen et `note` facultative. Aucune durée.
- PUT `/api/equipment/{id}/alerts/{key}` : activer/résoudre une alerte externe.
- POST `/api/equipment/{id}/telemetry` : métriques.

Les routes historiques, CRUD, déplacement, côté, redimensionnement, configuration et commandes WLED restent disponibles et documentées. Les éditions avec `revision` sont protégées contre les mises à jour concurrentes. Une erreur de sélection groupée est rejetée avant toute écriture WLED.

### Clé API facultative

Définir `API_TOKEN` dans la stack pour exiger `Authorization: Bearer <clé>`. La UI demande alors la clé, conservée uniquement dans `sessionStorage` de l’onglet ; le bouton de clé permet de la changer/effacer. Swagger utilise **Authorize**. Le WebSocket d’aperçu est également protégé. `/api/health`, Swagger et la spécification restent accessibles sans clé et ne contiennent pas l’inventaire réel.

Sans `API_TOKEN`, le comportement local historique est conservé. Pour un accès distant, utiliser HTTPS et les protections du reverse proxy adaptées à votre réseau. Ne pas placer le jeton dans un lien ou dans le JSON d’un équipement.

## Stockage

Le volume nommé contient :

- `led_strip_config.json` : inventaire, géométrie, fiches, réglages des sondes et seuils ; exportable dans l’UI.
- `operations.json` : maintenance, alertes, dernières mesures, état réseau et événements.

Chaque fichier est écrit atomiquement. L’export de configuration ne contient pas les états opérationnels : sauvegarder le volume entier pour conserver ces derniers. `OPERATIONS_PATH` permet un autre emplacement, à rendre accessible en écriture. Une mise à jour d’image conserve le volume.

## NetBox

Le [plugin installable](../integrations/netbox/README.md) fournit les commandes et une synchronisation explicite NetBox → Racklight. Il n’est pas installé automatiquement dans NetBox par le Compose Racklight. Sa configuration demande l’URL interne de Racklight, la clé éventuelle et l’ID de la baie NetBox.

Les tests clients/collecteur et la construction du package font partie de la CI principale. Un workflow séparé teste le chargement du plugin contre NetBox 4.3.0 et 4.7.3 ; les tests réels dans votre installation restent nécessaires avant activation. Docker et NetBox n’étant pas installés dans l’environnement de développement utilisé ici, ces vérifications complètes sont confiées à la CI.
