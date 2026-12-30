import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

client_module = load('racklight_client', 'integrations/netbox/netbox_racklight/client.py')
agent = load('racklight_agent', 'agents/host_agent.py')

class ClientTests(unittest.TestCase):
    def setUp(self):
        self.client = client_module.Client({'base_url':'https://racklight.invalid','api_token':'secret-token'})
        self.addCleanup(self.client.close)
        self.client.session.request = Mock()
        self.client.session.request.return_value.status_code = 200
        self.client.session.request.return_value.json.return_value = {'message':'ok'}

    def test_manual_maintenance_has_no_duration_and_preserves_false(self):
        self.client.action('server/one', 'maintenance_off')
        args, kwargs = self.client.session.request.call_args
        self.assertEqual(args[0], 'PUT')
        self.assertIn('server%2Fone/maintenance', args[1])
        self.assertEqual(kwargs['json']['active'], False)
        self.assertNotIn('duration', kwargs['json'])
        self.assertFalse(kwargs['allow_redirects'])
        self.assertEqual(self.client.session.headers['Authorization'], 'Bearer secret-token')

    def test_sync_creates_or_updates_using_revision(self):
        response = self.client.session.request.return_value
        response.json.side_effect = [{'configRevision':8},{'id':'x'},{'message':'saved'}]
        self.client.sync({'id':'x','name':'X','rack_units':[3]})
        args, kwargs = self.client.session.request.call_args
        self.assertEqual(args[0],'PUT'); self.assertEqual(kwargs['json']['revision'],8)

    def test_http_errors_do_not_expose_secret_or_url(self):
        self.client.session.request.return_value.status_code = 403
        with self.assertRaises(client_module.RacklightError) as error:
            self.client.action('x','identify')
        self.assertNotIn('secret-token',str(error.exception))
        self.assertNotIn('https://',str(error.exception))

    def test_unsupported_action_does_not_make_a_request(self):
        with self.assertRaises(client_module.RacklightError):self.client.action('x','delete-everything')
        self.client.session.request.assert_not_called()

    def test_invalid_urls_rejected(self):
        for url in ['file:///etc/passwd','https://user:pass@example.com','https://example.com?token=secret']:
            with self.assertRaises(client_module.RacklightError):client_module.Client({'base_url':url})

class AgentTests(unittest.TestCase):
    def test_collect_reports_real_values_and_preserves_smart_failure(self):
        psutil = Mock(); psutil.cpu_percent.return_value = 40; psutil.virtual_memory.return_value.percent = 70
        psutil.sensors_temperatures.return_value = {'cpu':[Mock(current=65)]}
        with patch.object(agent,'psutil',psutil),patch.object(agent.shutil,'disk_usage',return_value=Mock(total=100,used=93)),patch.object(agent.subprocess,'run',return_value=Mock(stdout=json.dumps({'smart_status':{'passed':False}}))):
            value=agent.collect(['/'],['/dev/sda'])
        self.assertEqual(value,{'online':True,'cpu':40,'ram':70,'disk':93.0,'temperature':65,'smartHealthy':False})

    def test_failed_smart_read_is_unknown_not_healthy(self):
        with patch.object(agent,'psutil',None),patch.object(agent.subprocess,'run',side_effect=OSError()),patch('sys.stderr',io.StringIO()):
            value=agent.collect([],['/dev/sda'])
        self.assertNotIn('smartHealthy',value);self.assertNotIn('cpu',value)

    def test_sender_uses_bearer_and_explicit_client_signature(self):
        opener=Mock();opener.open.return_value.__enter__ = Mock(return_value=Mock(status=200));opener.open.return_value.__exit__ = Mock(return_value=False)
        with patch.object(agent.urllib.request,'build_opener',return_value=opener):
            self.assertEqual(agent.send('https://example.invalid','rack/one',{'ram':30},'secret'),200)
        req=opener.open.call_args.args[0]
        self.assertEqual(req.method,'POST');self.assertEqual(req.get_header('Authorization'),'Bearer secret')
        self.assertIn('Racklight',req.get_header('User-agent'));self.assertIn('rack%2Fone',req.full_url)
        self.assertEqual(json.loads(req.data)['metrics']['ram'],30)

if __name__ == '__main__':unittest.main()
