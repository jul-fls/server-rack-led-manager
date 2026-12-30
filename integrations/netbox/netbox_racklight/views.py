import re
from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, redirect
from django.views.decorators.http import require_POST
from dcim.models import Device
from .client import Client, RacklightError

@login_required
@require_POST
def device_action(request, pk):
    device = get_object_or_404(Device.objects.restrict(request.user, 'change'), pk=pk)
    config = settings.PLUGINS_CONFIG['netbox_racklight']
    try:
        rack_id = int(config['rack_id'])
    except (ValueError, TypeError):
        messages.error(request, 'rack_id doit être un entier dans la configuration du plugin.')
        return redirect(device.get_absolute_url())
    if device.rack_id != rack_id:
        messages.error(request, 'Cet appareil ne fait pas partie de la baie Racklight configurée.')
        return redirect(device.get_absolute_url())
    action = request.POST.get('action')
    equipment_id = str(device.custom_field_data.get('racklight_id') or f'netbox-{device.pk}')
    client = None
    try:
        client = Client(config)
        if action == 'sync':
            height = device.device_type.u_height
            if device.position is None or height is None or height < 1 or int(height) != height or int(device.position) != device.position:
                raise RacklightError('Racklight nécessite une position et une hauteur entières en U (au moins 1U).')
            side = device.custom_field_data.get('racklight_side') or 'both'
            if side not in ('left', 'right', 'both'):
                raise RacklightError('racklight_side : left, right ou both attendu.')
            ip = str(device.primary_ip.address.ip) if device.primary_ip else ''
            result = client.sync({'id': equipment_id, 'name': device.name or str(device),
                'rack_units': list(range(int(device.position), int(device.position) + int(height))),
                'side': side, 'ip': ip, 'serial': device.serial or '',
                'model': str(device.device_type), 'netbox_url': request.build_absolute_uri(device.get_absolute_url())})
        else:
            color = request.POST.get('color', '#00ddaa')
            if not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
                raise RacklightError('Couleur invalide.')
            result = client.action(equipment_id, action, color, request.POST.get('note', '')[:1000])
        messages.success(request, result.get('message', 'Commande Racklight acceptée.'))
        if result.get('ledError'):
            messages.warning(request, 'État enregistré, mais l’indicateur LED n’a pas pu être appliqué.')
    except (RacklightError, ValueError, TypeError) as error:
        messages.error(request, str(error))
    finally:
        if client:
            client.close()
    return redirect(device.get_absolute_url())
