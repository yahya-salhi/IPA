# Dossier de cadrage du pilote — IPA

**Projet :** Assistant Pédagogique Intelligent (IPA)
**Références :** `spec4.md` (§1.6, §13.4, §18) · ticket 01 · `privacy-retention-policy.md` · `learner-notice.md`
**Date du document :** 2026-11-11
**Statut :** Approuvé partiellement — éléments dépendant des documents officiels en attente (voir registre §5)

---

## 1. Périmètre du pilote

| Élément | Décision | Statut |
|---|---|---|
| Module pilote | **Maintenance informatique** | ✅ Confirmé |
| Durée du programme | 300 h (valeur de référence spec4 §1.6) | ⏳ À confirmer contre le PDM |
| Cohorte opérationnelle | **Une seule cohorte** au départ ; le schéma en supporte plusieurs ; une 2e cohorte est une extension de validation (ticket 19) | ✅ Confirmé |
| Périmètre de contenu | **3 premières séances**, puis élargissement | ⏳ Séances à désigner à l'arrivée des documents |
| Sources du curriculum | Documents officiels + amendements du Formateur étiquetés séparément | ✅ Confirmé |
| Inférence IA | **Modèle local** sur le serveur du centre ; le modèle est choisi au ticket 02 (porte matérielle) ; adaptateurs cloud désactivés | ✅ Confirmé |
| Public IA | **Formateur d'abord** ; espace Apprenant et tuteur Socratique *gated* (tickets 16–17) | ✅ Confirmé |
| Déploiement | Serveur Windows local / LAN du centre, Docker Compose ; sauvegarde **et restauration** démontrées (tickets 03, 19) | ✅ Confirmé |
| Affinage (fine-tuning) | Exclu du pilote | ✅ Confirmé |

## 2. Décisions du registre (spec §18)

| ID | Décision | Enregistrement | Date |
|---|---|---|---|
| D-01 | Une cohorte opérationnelle d'abord | **Confirmée** — choix positif du porteur du projet, au-delà du défaut §18.2 | 2026-11-11 |
| D-02 | IA Formateur d'abord, espace Apprenant géré par gate | **Confirmée** — choix positif du porteur du projet | 2026-11-11 |
| D-05 | Module, durée, 3 premières séances | **Confirmée en partie** — module Maintenance informatique confirmé ; durée et séances en attente des documents officiels | 2026-11-11 |
| D-06 | Règles au niveau des critères du Guide d'Évaluation ; bandes 80/50 comme défauts temporaires configurables | **Approche confirmée, valeurs en attente** — la cartographie des critères exigera le Guide d'Évaluation réel (entrée du ticket 15) | 2026-11-11 |

## 3. Position vie privée / conservation

La politique de conservation et de suppression est approuvée par l'autorité responsable et fait foi pour le pilote : voir `privacy-retention-policy.md`. Les valeurs qu'elle fixe sont **configurées** dans le système (ticket 18), jamais codées en dur. Aucune implémentation ne démarre sur des règles de conservation ou de seuils non confirmées.

L'avis aux apprenants approuvé se trouve dans `learner-notice.md`.

## 4. Validation (sign-off)

**Porteur du projet / Formateur pilote** — confirme le périmètre §1 et les décisions D-01, D-02, D-05 (partie module), D-06 (approche) :

| Nom | Rôle | Date | Signature |
|---|---|---|---|
| [À compléter] | Formateur / porteur du projet | 2026-11-11 | |

**Autorité responsable (vie privée / conservation)** — approuve la position de la section 3 en tant qu'autorité responsable du centre pour le pilote, responsabilité assumée en pratique :

| Nom | Rôle | Date | Signature |
|---|---|---|---|
| [À compléter] | Autorité responsable du pilote | 2026-11-11 | |

## 5. Registre des éléments en attente

| # | Élément en attente | Déclencheur | Action de clôture |
|---|---|---|---|
| P-1 | Confirmation de la durée (300 h ?) contre les documents officiels | Upload du PDM (ticket 04, étape import) | Vérifier le total du PDM, mettre à jour §1, cocher le critère du ticket 01 |
| P-2 | Désignation des 3 premières séances | Curriculum extrait et revu (ticket 04) | Sélectionner les 3 séances avec le Formateur, mettre à jour §1 |
| P-3 | Critères du Guide d'Évaluation définissant la réussite du module | Upload du Guide d'Évaluation (ticket 04) | Extraire les critères vers `guide-evaluation-criteria.md`, prêt pour la configuration des seuils (ticket 15) |

Les tickets **02** (porte matérielle) et **03** (fondations) peuvent démarrer : ils ne dépendent d'aucun élément en attente. Les éléments P-1 à P-3 se clôturent lors de l'import des documents au ticket 04 ; le ticket 01 ne passe à ✅ qu'à ce moment-là.
