from urllib.parse import urlsplit, quote
import requests

class RacklightError(Exception):
    pass

class Client:
    def __init__(self, config):
        self.config = config
        if not isinstance(config.get('base_url'), str):
            raise RacklightError('base_url doit être une URL HTTP(S).')
        self.base = config['base_url'].rstrip('/')
        parsed = urlsplit(self.base)
        if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise RacklightError('base_url doit être une URL HTTP(S) sans identifiants ni query string.')
        self.session = requests.Session()
        self.session.headers.update({'Accept': 'application/json', 'User-Agent': 'NetBox-Racklight/0.1'})
        if config.get('api_token'):
            self.session.headers['Authorization'] = 'Bearer ' + config['api_token']

    def request(self, method, path, body=None, allow_missing=False):
        try:
            result = self.session.request(method, self.base + '/api' + path, json=body,
                timeout=self.config.get('timeout', 8), verify=self.config.get('verify_ssl', True), allow_redirects=False)
        except requests.RequestException:
            raise RacklightError('Racklight injoignable : réseau, certificat ou délai dépassé.') from None
        if result.status_code == 404 and allow_missing:
            return None
        if not 200 <= result.status_code < 300:
            # Never include the request URL or token in user-visible errors.
            raise RacklightError(f'Racklight a refusé la commande (HTTP {result.status_code}).')
        try:
            return result.json()
        except ValueError:
            raise RacklightError('Réponse Racklight invalide.') from None

    def close(self):
        self.session.close()

    def action(self, equipment_id, action, color='#00ddaa', note='Maintenance depuis NetBox'):
        target = '/equipment/' + quote(str(equipment_id), safe='')
        if action == 'light':
            return self.request('POST', target, {'color': color})
        if action == 'identify':
            return self.request('POST', target + '/blink', {'color': color, 'times': 3, 'interval': 350})
        if action in ('maintenance_on', 'maintenance_off'):
            return self.request('PUT', target + '/maintenance', {'active': action == 'maintenance_on', 'note': note})
        raise RacklightError('Action inconnue.')

    def sync(self, equipment):
        target = '/equipment/' + quote(equipment['id'], safe='')
        revision = self.request('GET', '/status')['configRevision']
        exists = self.request('GET', target, allow_missing=True)
        return self.request('PUT' if exists else 'POST', target if exists else '/equipment', {'equipment': equipment, 'revision': revision})
