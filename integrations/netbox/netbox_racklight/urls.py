from django.urls import path
from .views import device_action

urlpatterns = [path('device/<int:pk>/action/', device_action, name='device_action')]
