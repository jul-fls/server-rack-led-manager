from netbox.plugins import PluginConfig

class RacklightConfig(PluginConfig):
    name = 'netbox_racklight'
    verbose_name = 'Racklight'
    description = 'Rack LED controls and manual maintenance'
    version = '0.1.0'
    base_url = 'racklight'
    min_version = '4.3.0'
    max_version = '4.7.99'
    required_settings = ['base_url', 'rack_id']
    default_settings = {'api_token': '', 'verify_ssl': True, 'timeout': 8}

config = RacklightConfig
