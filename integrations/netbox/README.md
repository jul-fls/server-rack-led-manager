# Plugin NetBox Racklight

Plugin installable : commandes depuis les fiches **Device** NetBox, sans modèle ni migration propre.

## Installation

Dans l’environnement Python de NetBox (puis dans `local_requirements.txt` ou votre image NetBox personnalisée) :

```sh
pip install /chemin/server-rack-led-manager/integrations/netbox
```

Ou installer la wheel construite par la CI (artefact `netbox-racklight-package`). Une installation depuis Git est également possible : `pip install "git+https://github.com/jul-fls/server-rack-led-manager.git@master#subdirectory=integrations/netbox"` ; préférer un commit précis pour figer la version. Conserver cette dépendance lors des mises à jour NetBox.

Dans `configuration.py` :

```python
import os
PLUGINS = ['netbox_racklight']  # ajouter à votre liste existante
PLUGINS_CONFIG = {
    'netbox_racklight': {
        'base_url': 'http://racklight:3000',  # URL racine, sans /api
        'rack_id': 1,  # ID de LA baie NetBox liée à cette instance Racklight
        'api_token': os.environ.get('RACKLIGHT_API_TOKEN', ''),
        'verify_ssl': True,
        'timeout': 8,
    }
}
```

Exécuter les vérifications habituelles NetBox (`manage.py check`), puis redémarrer les services web et workers. Le plugin déclare la plage NetBox **4.3–4.7** ; un workflow séparé teste le chargement, le template et les URLs contre 4.3.0 et 4.7.3. La compatibilité avec votre installation reste à vérifier avant activation en production ; aucun NetBox réel de votre infrastructure n’a été modifié.

## Utilisation

Sur un appareil de la baie configurée :

- **Synchroniser vers Racklight** crée ou met à jour son équipement, sa position, sa hauteur, son IP principale, son modèle, sa série et le lien NetBox.
- **Éclairer**, **Repérer**, **Maintenance** et **Fin maintenance** commandent Racklight directement.
- Les actions exigent la permission de modification de l’appareil, avec les restrictions d’objet NetBox. Les requêtes modifiant un état sont des POST protégés par CSRF côté NetBox.

Par défaut, l’identifiant Racklight est `netbox-<ID appareil>`. Pour relier un équipement déjà présent dans Racklight, créer un champ personnalisé texte NetBox **racklight_id** sur les appareils avec l’ID existant (par exemple `equip2`). Champ personnalisé facultatif **racklight_side** : `left`, `right` ou `both` (par défaut). La face avant/arrière NetBox n’est pas assimilée à gauche/droite.

Seules les hauteurs et positions entières en U sont prises en charge. La synchronisation est **explicite, de NetBox vers Racklight** : aucun déplacement dans Racklight n’écrit automatiquement dans NetBox. Les seuils de monitoring, notes et autres champs non synchronisés sont conservés lors d’une mise à jour.

Le plugin ne crée pas de capteurs SMART ou température dans NetBox : les agents ou Home Assistant envoient ces données à l’API Racklight.

Le jeton reste côté serveur, les redirections HTTP ne sont pas suivies et les erreurs n’affichent ni jeton ni URL contenant des identifiants. Le client et le collecteur disposent de tests unitaires dans `test/integrations_test.py`.
