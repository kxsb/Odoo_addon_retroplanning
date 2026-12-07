# SOL Planning — Odoo 18

Module de planification stratégique : plan d’action hiérarchique, Gantt (mois, semaines, jours), synthèse de densité par axe et To-do journalière avec inscription dans Odoo Calendar.

## Installation

Ajouter le dossier `sol_retroplanning` à un chemin d’addons Odoo 18, actualiser la liste des applications et installer SOL - Rétroplanning. Dépendances Odoo : `base`, `web`, `calendar`. Accès depuis le menu Rétroplanning.

## Données et droits

Les administrateurs et membres du groupe Gestionnaire de rétroplanning ont accès aux plannings partagés. Les To-do sont personnelles (règles d’enregistrement). Les rendez-vous Calendar sont lus et créés avec les droits de l’utilisateur connecté, dans l’agenda de l’unique utilisateur interne actif associé au rétroplanning. Sans destination unique, la publication est désactivée. Les horaires sont exprimés dans le fuseau de l’utilisateur connecté, puis enregistrés en UTC. Les To-do restent personnelles. La suppression d’un planning conserve les rendez-vous Calendar déjà créés.

L’import XLSX crée un nouveau rétroplanning ; l’export reprend le modèle intégré. Limites actuelles du modèle : cinq axes, douze activités par axe, dix sous-tâches par activité et quarante semaines dans la vue calendaire. Les échéances hors de cette vue restent dans le suivi. Aucun jeu de données interne n’est nécessaire à l’installation.

## État de validation

Version de développement 18.0.0.4.8 (patch 029). Les tests couvrent les contraintes de hiérarchie, de dates et de créneaux, ainsi que la projection des rendez-vous. La suite doit être exécutée sur une instance Odoo avant publication.

La To-do charge uniquement le jour choisi. Le calendrier de l’utilisateur associé (organisateur ou invité, avec les droits Odoo) apparaît dans une colonne distincte. Les titres non autorisés sont masqués. Les rendez-vous inscrits depuis la To-do sont affichés une seule fois dans cette colonne et restent modifiables depuis Calendar uniquement. Les conflits avec des rendez-vous occupés sont signalés sans interdire la planification.

Licence : LGPL-3 (manifeste).
