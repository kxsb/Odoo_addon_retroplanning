# Installation et recette — SOL Planning

## 1. Préconditions

- Odoo 18 et PostgreSQL opérationnels. Les chemins, utilisateur système, configuration, image Docker et nom de base doivent être adaptés à l’hébergement réel.
- Les modules Odoo `base`, `web` et `calendar` doivent être disponibles. Vérifier `lxml` et `pytz` dans l’environnement Python **qui exécute Odoo** (dans le conteneur le cas échéant) : `python3 -c "import lxml, pytz"`.
- Prévoir une sauvegarde cohérente de la base **et du filestore**, et conserver la configuration et la version du code avant changement. Tester la restauration.
- Utiliser d’abord une base jetable ou une copie de préproduction neutralisée (courriels et intégrations externes désactivés). Ne pas lancer les tests sur la production.

## 2. Récupération du module

```bash
git clone --branch v0.1.0-rc.1 --depth 1 \
  https://github.com/kxsb/Odoo_addon_retroplanning.git sol-planning
```

Le dossier `sol-planning/sol_retroplanning` doit être présent sous un chemin d’addons persistant, monté dans le conteneur si Docker est utilisé. Conserver le nom `sol_retroplanning`. Ajouter son **dossier parent** au `addons_path` effectif, sans remplacer les autres chemins. En Doodba, déclarer le dépôt/montage dans la configuration persistante du déploiement, et non uniquement dans un fichier de configuration généré.

Ne pas copier les sauvegardes, scripts de développement, fichiers de test internes ni les données de l’instance de développement. Ne pas installer les dépendances à la volée dans un conteneur éphémère : si nécessaire, les déclarer dans l’image ou le mécanisme de dépendances de l’hébergeur.

## 3. Installation et tests sur une base dédiée

Avec le binaire et la configuration habituels d’Odoo, sur une **base jetable vide déjà créée**, exécuter (adapter les valeurs) :

```bash
odoo -c /chemin/odoo.conf -d sol_planning_recette \
  --db-filter='^sol_planning_recette$' --workers=0 --max-cron-threads=0 \
  --http-port=18069 --without-demo=all \
  -i sol_retroplanning --test-enable \
  --test-tags /sol_retroplanning --stop-after-init
```

Utiliser un processus ou conteneur isolé, sans concurrence avec un service Odoo sur cette base. Vérifier le journal : installation terminée, tests effectivement exécutés et zéro échec/erreur. Un code de sortie seul n’est pas une recette suffisante. Si l’hébergement force le nom de base ou les arguments du lancement, demander à l’administrateur d’adapter sa commande. Ne jamais utiliser un nom de base de production dans cette commande.

## 4. Installation sur la préproduction puis la production

Après recette et sauvegarde, redémarrer/reconstruire Odoo selon les procédures de l’hébergeur afin de rendre l’addon visible. Dans Odoo : activer le mode développeur, Applications > Actualiser la liste des applications, chercher « SOL - Rétroplanning », puis Installer. Si le module existe déjà, effectuer une mise à niveau et non une désinstallation. Vérifier le journal et l’état du module.

Alternative CLI, dans une fenêtre de maintenance, avec le processus habituel arrêté et la configuration appropriée : `odoo -c /chemin/odoo.conf -d NOM_BASE -i sol_retroplanning --stop-after-init` (ou `-u sol_retroplanning` pour une mise à niveau). Redémarrer ensuite le service normal. N’utiliser cette procédure qu’après validation des tests et sauvegarde complète.

## 5. Paramétrage des accès

Attribuer le groupe « Rétroplanning - Administrateur » uniquement aux utilisateurs internes habilités à consulter, éditer et supprimer **tous** les rétroplannings partagés. Les administrateurs Odoo ont aussi accès. Ce module n’isole pas les plans par équipe ou société ; vérifier que ce modèle de droits est acceptable. Les To-do restent propres à chaque utilisateur. Ne pas élargir les droits Calendar pour contourner un refus.

Créer un planning vide, ou importer un XLSX via le formulaire de création. Associer l’agenda de l’utilisateur cible dans les paramètres ; la synchronisation exige une cible unique. Vérifier son fuseau horaire et celui de l’utilisateur qui prépare les To-do. Aucun import historique n’est fourni.

## 6. Recette fonctionnelle avant mise en production

| Test | Résultat attendu |
|---|---|
| Installation neuve sans historique | Menu Rétroplanning visible pour un compte habilité ; aucun planning interne livré. |
| Compte interne non habilité | Pas de menu ni d’accès aux routes du module. |
| Création / édition / suppression d’un plan fictif | Axes et tâches correctement conservés ou supprimés ; confirmation avant suppression. |
| Trois niveaux, trois échelles et chaleur | Navigation sans état hybride ; tâches terminées exclues de la densité. |
| Import/export XLSX | Aller-retour sans perte des activités, dates, priorités, clôtures et commentaires dans les limites documentées. |
| To-do de deux utilisateurs | Chacun ne voit que ses propres listes ; vérifier les droits ORM également. |
| Glisser-déposer / étirement | Durées valides, chevauchements To-do refusés. |
| Calendar : aucune / plusieurs cibles | Publication indisponible. |
| Calendar : une cible différente du compte connecté | Rendez-vous dans l’agenda associé si les droits le permettent ; aucun doublon après seconde synchronisation. |
| Déplacement / étirement après synchronisation | Rendez-vous lié actualisé ; rendez-vous externe non écrasé. |
| Détachement et transfert | Confirmation et respect des droits ; conservation/suppression selon le choix. |
| Rendez-vous privés, changements externes et fuseaux | Pas de divulgation des détails privés ; conflits signalés ; heures correctes. |
| Suppression d’un plan avec RDV liés | Les RDV Calendar restent présents. |
| Redémarrage / actualisation navigateur | Pas d’erreur serveur, assets chargés, état persistant. |

## 7. Retour arrière

Conserver le commit/tag précédemment déployé. Un rollback du code ne défait pas les écritures dans Calendar ni les changements de base. Si nécessaire, arrêter Odoo et restaurer l’ensemble cohérent base + filestore + code/configuration sauvegardés, selon la procédure de l’hébergeur. La désinstallation du module peut supprimer les données de planning : elle ne doit pas servir de rollback improvisé.

## Limites de cette version

Version candidate à installer en préproduction en premier. Tests ORM inclus mais non exécutés dans l’environnement de préparation de ce dépôt ; pas de certification de production. Export XLSX limité à 5 axes, 12 activités par axe, 10 sous-tâches par activité et 40 semaines de calendrier. Les To-do et événements Calendar ne sont pas exportés. La synchronisation de plusieurs agendas et les permissions par plan/société ne sont pas prises en charge.
