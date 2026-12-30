"""Optional host-side Racklight collector. No agent runs on the WLED controller."""
import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    import psutil
except ImportError:
    psutil = None

def collect(mounts, smart_devices):
    metrics = {'online': True}
    disks = []
    for mount in mounts:
        try:
            usage = shutil.disk_usage(mount)
            if usage.total:
                disks.append(100 * usage.used / usage.total)
        except OSError:
            print('Disque non accessible :', mount, file=sys.stderr)
    if disks:
        metrics['disk'] = round(max(disks), 2)
    if psutil:
        metrics['cpu'] = psutil.cpu_percent(interval=1)
        metrics['ram'] = psutil.virtual_memory().percent
        if hasattr(psutil, 'sensors_temperatures'):
            try:
                temperatures = [sensor.current for sensors in psutil.sensors_temperatures().values() for sensor in sensors if sensor.current is not None]
                if temperatures:
                    metrics['temperature'] = max(temperatures)
            except (OSError, RuntimeError):
                pass
    states = []
    for device in smart_devices:
        try:
            result = subprocess.run(['smartctl', '-H', '-j', device], capture_output=True, text=True, timeout=8, check=False)
            passed = json.loads(result.stdout).get('smart_status', {}).get('passed')
            states.append(passed if isinstance(passed, bool) else None)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            states.append(None)
    if False in states:
        metrics['smartHealthy'] = False
    elif states and all(state is True for state in states):
        metrics['smartHealthy'] = True
    if None in states:
        print('État SMART inconnu pour au moins un disque (permissions / smartctl / matériel).', file=sys.stderr)
    return metrics

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def send(base_url, equipment_id, metrics, token):
    parsed = urllib.parse.urlsplit(base_url)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError('URL Racklight invalide')
    url = base_url.rstrip('/') + '/api/equipment/' + urllib.parse.quote(equipment_id, safe='') + '/telemetry'
    data = json.dumps({'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'metrics': metrics}).encode()
    headers = {'Content-Type': 'application/json', 'User-Agent': 'Racklight-Host-Agent/1.0'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        with urllib.request.build_opener(NoRedirect).open(urllib.request.Request(url, data=data, headers=headers, method='POST'), timeout=15) as response:
            return response.status
    except urllib.error.HTTPError as error:
        raise RuntimeError(f'Racklight HTTP {error.code}') from None
    except urllib.error.URLError:
        raise RuntimeError('Racklight injoignable (réseau / TLS)') from None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--equipment', required=True)
    parser.add_argument('--interval', type=int, default=30)
    parser.add_argument('--mount', action='append')
    parser.add_argument('--smart-device', action='append', default=[])
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    if args.interval < 15:
        parser.error('interval >= 15 secondes')
    if not psutil:
        print('psutil absent : seules les métriques disque / SMART / online seront émises.', file=sys.stderr)
    while True:
        try:
            status = send(args.url, args.equipment, collect(args.mount or [os.path.abspath(os.sep)], args.smart_device), os.environ.get('RACKLIGHT_API_TOKEN', ''))
            print(f'Télémétrie acceptée : HTTP {status}', flush=True)
        except (ValueError, RuntimeError) as error:
            print(str(error), file=sys.stderr)
            if args.once:
                return 1
        if args.once:
            return 0
        time.sleep(args.interval)

if __name__ == '__main__':
    sys.exit(main())
