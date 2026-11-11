# Politique de vie privée et de conservation — Pilote IPA

**Références :** `spec4.md` §13.4 · ticket 01 · ticket 18 · `pilot-scope-signoff.md` §3
**Date :** 2026-11-11 · **Version :** 1.0
**Statut :** Approuvée par l'autorité responsable — avec un point de vérification ouvert (§10)

---

## 1. Objet et champ d'application

Cette politique fixe la position du centre pour le pilote IPA : finalité, information des apprenants, accès, rectification, conservation et suppression des données personnelles traitées par la plateforme (soumissions formatives, travaux TP, résultats, preuves de compétences, conversations du tuteur si activé). Elle engage le pilote ; le ticket 18 la transforme en comportement opérationnel.

## 2. Autorité responsable

L'autorité responsable de cette politique pour le pilote est : **[À compléter — nom, rôle]**, qui l'assume en pratique pour le compte du centre. Les demandes d'accès et de rectification lui sont adressées (directement ou via le Formateur).

## 3. Finalité et minimisation

- Les données sont collectées **uniquement pour la formation** : préparation et diffusion des séances, suivi des apprentissages, évaluation formative, preuves de compétences.
- Aucune donnée d'apprenant n'est utilisée pour entraîner un modèle sans politique séparée explicite et autorisation valide (spec §13.4).
- Aucune analytique externe : seuls les événements d'audit locaux sont enregistrés (spec §14.2).
- Ne sont collectées que les données nécessaires à la formation ; la présence est un contexte, jamais une preuve de maîtrise.

## 4. Information des apprenants

Les apprenants sont informés, via l'avis approuvé (`learner-notice.md`), de ce que le Formateur peut inspecter : leurs soumissions et résultats, et — si le tuteur Socratique est activé plus tard — leurs conversations avec le tuteur (revues dans le cadre de leur cohorte). Cet avis est approuvé par l'autorité responsable.

## 5. Accès et rectification

- L'apprenant peut demander l'accès à ses enregistrements et leur rectification auprès du Formateur ou de l'autorité responsable.
- **Délai de réponse : 15 jours.**
- Chaque demande et sa résolution sont journalisées (acteur, action, cible, date).
- L'application garantit déjà qu'un apprenant n'accède qu'à ses propres données ; la rectification corrige le fond, pas seulement l'affichage.

## 6. Conservation

| Données | Durée de conservation | Origine de la valeur |
|---|---|---|
| Soumissions des apprenants (réponses formatives, travaux TP) | **Fin de cohorte + 12 mois** | Proposition spec2, adoptée par l'autorité |
| Conversations du tuteur (si activé) | **Fin de cohorte + 12 mois** | Proposition spec2, adoptée par l'autorité |
| Résultats, évaluations et preuves de compétences | **Fin de cohorte + 12 mois** | Aligné sur les dossiers de formation — *à vérifier contre toute obligation légale de conservation des résultats (voir §10)* |
| Documents officiels, packs générés, versions publiées | **Jusqu'à suppression du module** | Proposition spec2, adoptée par l'autorité |
| Journal d'audit (`audit_events`) | **5 ans** (défaut proposé ; l'autorité peut fixer autrement) | Défaut de l'agent, à confirmer |

Ces valeurs sont **configurées** dans le système au ticket 18 — jamais codées en dur.

## 7. Suppression

- **Suppression programmée** selon les durées du §6 (implémentée au ticket 18).
- **Suppression anticipée** des données d'un module par le rôle autorisé (l'autorité responsable) ; la suppression est **scopée** — celle d'une cohorte ou d'un module ne peut toucher les données d'une autre cohorte ou d'un autre module.
- La suppression journalise acteur, horodatage, données concernées et résultat, **sans conserver inutilement le contenu supprimé**.
- Le droit de demander la suppression suit cette politique et la procédure de l'autorité — aucun mécanisme n'est présumé « réservé au seul Formateur » (spec §13.4).

## 8. Sauvegardes

- **Expiration proposée des sauvegardes : 3 mois** (à approuver par l'autorité).
- La suppression se propage aux sauvegardes **selon la politique approuvée**, dans la limite de leur expiration (spec §13.4).

## 9. Localité des données et services externes

- Toutes les données restent sur le serveur local du centre. Aucun service de modèle externe n'est utilisé pendant le pilote : les requêtes, données personnelles et supports de cours ne quittent pas le centre (spec §11.1).
- Les adaptateurs cloud restent **désactivés** ; toute utilisation future exige une approbation institutionnelle/vie privée explicite, enregistrée dans l'historique de révision de cette politique (spec §11.2).

## 10. Conformité — point de vérification ouvert

- **INPDP :** le traitement de données personnelles par le centre nécessite-t-il une déclaration ou une autorisation auprès de l'Instance Nationale de la Protection des Données Personnelles ?
  **Réponse de l'autorité : [À confirmer avec l'administration du centre avant la mise en service du pilote].**
- Vérifier également toute obligation légale de conservation des résultats de formation (§6) auprès de l'administration du centre.
- Cette politique enregistre des **décisions institutionnelles du pilote** ; elle ne constitue pas une conclusion juridique (spec §13.4).

## 11. Révision

La politique est révisée si : le tuteur est activé (ticket 17), un usage cloud est envisagé, ou le cadre institutionnel change. Toute révision est datée et enregistrée ci-dessous.

| Version | Date | Changement | Décision de |
|---|---|---|---|
| 1.0 | 2026-11-11 | Version initiale — valeurs adoptées de la proposition spec2 | [À compléter] |

## 12. Approbation

En tant qu'autorité responsable du centre pour le pilote, j'approuve la présente politique, valeurs du §6 et de §8 incluses :

| Nom | Rôle | Date | Signature |
|---|---|---|---|
| [À compléter] | Autorité responsable du pilote | 2026-11-11 | |
