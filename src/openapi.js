const string = { type: 'string' }, boolean = { type: 'boolean' };
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const object = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', example: '#00ddaa' };
const thresholds = object(Object.fromEntries(['temperature', 'cpu', 'ram', 'disk'].map(key => [key, { type: 'number', minimum: 0, maximum: key === 'temperature' ? 250 : 100 }])));
const equipment = object({ id: string, name: string, type: string, rack_units: { type: 'array', minItems: 1, items: integer(0,1000), example: [5,6,7] }, side: { type: 'string', enum: ['left','right','both'] }, ip: string, admin_url: { type: 'string', format: 'uri' }, netbox_url: { type: 'string', format: 'uri' }, model: string, serial: string, notes: string, monitor: object({ enabled: boolean, method: { type: 'string', enum: ['ping','tcp'] }, host: string, port: integer(1,65535), failureThreshold: integer(1,10), staleSeconds: integer(30,86400), ledAlerts: boolean, alertMode:{type:'string',enum:['solid','blink']}, thresholds }) }, ['id','name','rack_units']);
const animation = object({ color, times: integer(1,20), interval: integer(100,5000) });
const metrics = object({ cpu: { type:'number', minimum:0,maximum:100 }, ram: {type:'number',minimum:0,maximum:100}, disk:{type:'number',minimum:0,maximum:100}, temperature:{type:'number',minimum:-100,maximum:250}, smartHealthy:boolean, online:boolean });
metrics.example = {temperature:55, disk:50, ram:40, cpu:15, smartHealthy:true, online:true};
const spec = { openapi:'3.0.3', info:{title:'Racklight API',version:'2.0.0',description:'API locale WLED / baie. Maintenance sans expiration, télémétrie complète par échantillon, alertes externes explicites. Les métriques CPU/RAM/disque sont des pourcentages, la température en °C. Une clé Bearer est exigée uniquement si API_TOKEN est défini. Les éditions avec revision protègent des modifications concurrentes. Les états opérationnels sont persistants. ledError signifie que l’état est enregistré mais que WLED n’a pas pu être mis à jour.'}, servers:[{url:'/api'}], security:[{bearerAuth:[]}], components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer'}},schemas:{Equipment:equipment,Metrics:metrics,Error:object({error:string})}}, paths:{} };
function add(path,method,summary,schema,status=200,description='') {
  const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map(m=>({name:m[1],in:'path',required:true,schema:string}));
  const op = { summary,description,operationId:method+'_'+path.replace(/[^a-zA-Z0-9]+/g,'_'),parameters,responses:{[status]:{description:'Succès',content:{'application/json':{schema:{}}}},default:{description:'Erreur (400 invalide, 401 clé requise, 404 inconnu, 409 conflit, 500 stockage, 502 WLED)',content:{'application/json':{schema:{$ref:'#/components/schemas/Error'}}}}} };
  if(schema)op.requestBody={required:true,content:{'application/json':{schema}}};
  (spec.paths[path] ||= {})[method]=op;
}
for(const [path,title] of [['/health','Santé et révision du service'],['/status','Géométrie et équipements'],['/wled','État réel WLED'],['/config','Télécharger la configuration active'],['/operations','États, maintenance, alertes et historique'],['/equipment','Lister les équipements avec leur état opérationnel'],['/equipment/{id}','Fiche complète d’un équipement']])add(path,'get',title);
spec.paths['/health'].get.security=[];
add('/config','post','Importer la configuration complète',{type:'object'},200,'Les changements sont appliqués à chaud. Refusé pendant une animation.');
add('/equipment','post','Ajouter un équipement',object({revision:integer(1,1e9),equipment:{$ref:'#/components/schemas/Equipment'}},['equipment']),201);
add('/equipment/{id}','put','Modifier un équipement',object({revision:integer(1,1e9),equipment:{type:'object',description:'Champs Equipment à modifier ; id reste fixe.'}},['equipment']));
add('/equipment/{id}','delete','Supprimer un équipement',object({revision:integer(1,1e9)}));
add('/equipment/{id}/move','post','Déplacer ou changer de côté',object({delta:{type:'integer'},side:{type:'string',enum:['left','right','both']},revision:integer(1,1e9)},['delta','revision']));
add('/equipment/{id}/resize','post','Redimensionner une plage contiguë',object({edge:{type:'string',enum:['top','bottom']},delta:{type:'integer'},minU:integer(1,1000),maxU:integer(1,1000),revision:integer(1,1e9)},['edge','delta','minU','maxU','revision']));
add('/equipment/{id}/maintenance','put','Activer ou terminer la maintenance manuelle',object({active:boolean,note:{type:'string',maxLength:1000}},['active']),200,'Aucun timer. active=false termine la maintenance. La note et le mode persistent après redémarrage. L’indicateur ambre est appliqué une fois, sans boucle forçant WLED.');
add('/equipment/{id}/alerts/{key}','put','Créer ou résoudre une alerte externe',object({active:boolean,severity:{type:'string',enum:['warning','critical']},message:{type:'string',maxLength:1000},source:{type:'string',maxLength:64,example:'home-assistant'}},['active']),200,'La clé est stable (lettres, chiffres, point, tiret, underscore). source=monitor est réservée. Même clé+source : mise à jour idempotente ; active=false résout l’alerte.');
add('/equipment/{id}/telemetry','post','Envoyer un échantillon complet de métriques',object({observedAt:{type:'string',format:'date-time'},metrics:{$ref:'#/components/schemas/Metrics'}},['metrics']),200,'Les métriques omises deviennent inconnues sans résoudre les alertes précédentes. Un échantillon plus ancien est refusé. Les seuils de l’équipement produisent les alertes ; smartHealthy=false signale un défaut SMART. La fraîcheur est contrôlée par monitor.staleSeconds (300 s par défaut).');
add('/equipment-actions','post','Éclairer ou repérer plusieurs équipements',object({ids:{type:'array',minItems:1,maxItems:100,items:string},action:{type:'string',enum:['light','identify']},...animation.properties},['ids','action']),200,'identify répond 202 ; light répond 200. Validation de toute la sélection avant écriture WLED.');
for(const base of ['/equipment/{id}','/rack-unit-u/{unum}','/rack-unit-u/range/{range}']) {
 add(base,'post','Éclairer une cible',object({color},['color']));
 add(base+'/blink','post','Repérer une cible',animation,202);
}
add('/led/{side}','post','Éclairer des LEDs locales',object({leds:{type:'array',items:object({index:integer(0,16383),color},['index','color'])}},['leds']));
add('/wled/control','post','Alimentation, luminosité ou preset',object({on:boolean,brightness:integer(1,255),preset:integer(1,250)}));
for(const [p,s] of [['/reset','Blanc de travail'],['/clear','Effacer les LEDs'],['/wled/release','Rendre la main à Home Assistant'],['/animations/stop','Arrêter les animations'],['/test/side/{side}','Tester un côté']])add(p,'post',s,object({}));
add('/test/scan-u','post','Balayer les unités',object({from:integer(1,1000),to:integer(1,1000),times:integer(1,20),interval:integer(100,5000)}),202);
module.exports=spec;
