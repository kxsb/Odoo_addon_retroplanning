# SOL Planning — Rétroplanning pour Odoo 18

Addon de planification stratégique et quotidienne développé pour le Mouvement Sol.

**Version candidate : `v0.1.0-rc.1` — version technique Odoo `18.0.0.4.8`.**

## Fonctionnalités

- Plans d’action : axes, activités, sous-tâches, priorités, dates, commentaires et clôtures.
- Rétroplanning : Gantt mensuel, hebdomadaire et quotidien ; synthèse de densité par axe ; affichage des agendas associés.
- To-do personnelle : grille horaire, glisser-déposer, durée de 15 minutes à 8 heures ; bac à sable local et synchronisation explicite avec Calendar.
- Import et export XLSX dans un modèle intégré, sans dépendance à un classeur externe.
- Interface intégrée à Odoo et mode autonome, panneau latéral rétractable.

<img width="2379" height="938" alt="image" src="https://github.com/user-attachments/assets/11b845a0-17e5-4994-a165-744d26e16f8a" />

<img width="2089" height="1072" alt="image" src="https://github.com/user-attachments/assets/0882c828-096a-4ca2-a9d1-fc036e393678" />


## Installation

Lire **[le guide d’installation et de recette](docs/INSTALLATION.md)** avant toute installation en production.

Le dépôt contient le module complet `sol_retroplanning/`. Il ne faut appliquer aucun patch historique. Compatible Odoo 18 ; aucune compatibilité Odoo 12 ni autre version n’est affirmée. Dépendances Odoo : `base`, `web`, `calendar`. Dépendances Python utilisées : `lxml`, `pytz` (habituellement déjà incluses dans Odoo 18).

## Droits et données

Le groupe « Rétroplanning - Administrateur » et les administrateurs Odoo accèdent aux plannings partagés, y compris leur suppression. Les To-do sont personnelles, par utilisateur, planning et date. La synchronisation cible l’unique utilisateur interne actif associé au planning ; sans cible unique elle est indisponible. Les droits Calendar de l’utilisateur connecté restent applicables. Les heures de To-do utilisent le fuseau du compte connecté. La publication ne constitue pas un transfert de propriété de la To-do. Les rendez-vous Calendar indépendants ne sont pas modifiables depuis le module.

L’export XLSX conserve au maximum 5 axes, 12 activités par axe et 10 sous-tâches par activité. En cas de dépassement, l’export est refusé. La vue calendaire du classeur couvre 40 semaines ; les dates ultérieures restent dans le suivi. L’export ne contient pas les To-do ni les rendez-vous Calendar. Aucun rétroplanning interne n’est livré.

## État de validation

Version candidate, reconstruite à partir d’une archive du module testé et des correctifs 028, 029 V2 et 030 vérifiés par SHA-256. Contrôles de syntaxe Python/JavaScript/XML et test isolé d’aller-retour XLSX effectués. La suite métier Odoo et la recette complète sur une base de préproduction restent obligatoires avant mise en production.

Licence déclarée dans le manifeste : LGPL-3 ; voir [LICENSE](LICENSE) et [COPYING](COPYING).


