from netbox.plugins import PluginTemplateExtension

class DevicePanel(PluginTemplateExtension):
    models = ['dcim.device']

    def right_page(self):
        return self.render('netbox_racklight/device_panel.html')

template_extensions = [DevicePanel]
