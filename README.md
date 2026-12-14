# Collecte GNSS — Arpent-Nord

Application Android de collecte qui se branche directement aux récepteurs GNSS par Bluetooth, sans passer par les applications des fabricants.
**En essai (v0)** : connexion au récepteur, état RTK en direct, corrections NTRIP, mesure de points par moyenne avec critères, **travail avec système de coordonnées (MTM, CGVD28)**, export CSV.

## Principe

```
Récepteur (Emlid, Trimble…) ──Bluetooth──► Module natif Android ──► Interface web (HTML/JS)
                                   ▲                                   │ pilotes par marque
                 corrections RTCM  │                                   │ mesure, critères, export
Serveur NTRIP ──Internet──► Client NTRIP                               ▼
                                                               CSV → SharePoint / OneDrive
```

- **Pilotes par marque** (`www/js/drivers.js`) : Emlid RX, RX2, RS4, Trimble R8 à R12 (NMEA), Leica GS07/GS16/GS18 (NMEA), NMEA générique, simulation. Ajouter un récepteur = ajouter un pilote.
- **Noyau** indépendant du récepteur : `nmea.js` (décodage), `survey.js` (moyenne, contrôle de qualité, CSV).
- **Module natif** (Java, sans dépendance externe) : `GnssService` (service au premier plan qui porte la collecte, écran éteint compris), `BluetoothLink` (port série Bluetooth), `NtripClient` (corrections), `RtcmScanner` (position de la base), `GnssBridge` (pont avec l'interface).
- Données (réglages, points, identifiants NTRIP) **conservées sur l'appareil seulement**. Rien de privé dans ce dépôt.

## Structure

| Emplacement | Contenu |
|---|---|
| `app/src/main/assets/www/` | Interface : `index.html`, `js/`, polices Barlow |
| `app/src/main/java/com/arpentnord/collecte/` | Module natif Android |
| `tests/core.test.js` | Tests du noyau (`node tests/core.test.js`) |
| `tools/maj-codes.js` | Mise à jour de la liste des codes à partir de « Recherche de codes » |
| `.github/workflows/build-apk.yml` | Compilation automatique de l'APK par GitHub |

## Mise en place (une seule fois)

1. Créer le dépôt **`Arpent-Nord/APP-Collecte-GNSS`** et y téléverser tout le contenu de ce dossier (y compris le dossier caché `.github`).
2. Dans le dépôt : **Settings › Secrets and variables › Actions › New repository secret**, ajouter les 4 secrets fournis à part (fichier confidentiel) :
   `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`.
   Sans eux, l'APK fonctionne, mais chaque nouvelle version exige de désinstaller l'ancienne (et efface les points sur l'appareil).
3. Onglet **Actions** : la compilation démarre à chaque envoi sur `main` (environ 5 min). On peut aussi la lancer avec « Run workflow ».

## Versions (gestion des versions Arpent-Nord)

Numérotation `vMAJEUR.MINEUR.CORRECTIF` du système `01_Validation_des_versions` ; **v0 = en essai**, v1.0.0 à la mise en service.

- **Compilation d'essai** : chaque envoi sur `main` produit un APK `Collecte-GNSS-0.3.0-essai.N.apk` publié dans la pré-release **« essai »** (remplacée à chaque envoi, jamais « Latest »). Aucun tag de version n'est créé automatiquement.
- **Version officielle** : créée avec `01_GERER_VERSIONS.bat` (choix 2 : correctif, mineur, majeur) ou « Draft a new release » avec un tag `vX.Y.Z`. Sa publication relance la compilation, qui joint `Collecte-GNSS-X.Y.Z.apk` à la release ; elle devient « Latest ».
- Le numéro s'affiche au bas de l'application (« version 0.3.0 » ou « 0.3.0-essai.N »). Le code de version Android suit le numéro de compilation (toujours croissant).
- Message d'envoi : remplacer « Add files via upload » par ce qui a changé (il apparaît dans l'état des versions et les releases).

## Installer sur un appareil Android (téléphone, tablette, TSC5)

1. Ouvrir la page Releases du dépôt sur l'appareil et télécharger l'APK : release **Latest** (version officielle) ou pré-release **essai** (dernière compilation).
2. Autoriser l'installation d'applications de cette source quand Android le demande.
3. Au premier lancement, accepter l'autorisation **Appareils à proximité** (Bluetooth).

## Préparer les récepteurs

**Apparier** chaque récepteur dans *Réglages Android › Bluetooth* avant d'ouvrir l'application. Un récepteur Bluetooth ne se connecte qu'à un seul appareil à la fois : fermer Emlid Flow ou Trimble Access.

- **Emlid RS4 / RX2** : dans Emlid Flow, une seule fois : *Sortie de position* = Bluetooth, NMEA (GGA, GST, RMC). *Entrée des corrections* = Bluetooth. (Noms de menus à valider selon le firmware.)
- **Emlid RX** : apparier. Vérifier que les corrections relayées par l'application sont acceptées.
- **Trimble R8 à R12** : avec Trimble Access, l'interface web du récepteur ou un utilitaire Trimble, activer la sortie NMEA **GGA + GST** sur le port Bluetooth et l'enregistrer comme réglage au démarrage. Vérifier l'entrée RTCM par Bluetooth pour chaque modèle.

## Essai terrain — liste de vérification (étape 0)

- [ ] Le récepteur apparaît dans la liste et se connecte.
- [ ] La solution passe de *Autonome* à *RTK flottant* puis *RTK fixe* une fois les corrections démarrées.
- [ ] L'âge des corrections reste sous 2 à 3 s.
- [ ] Les précisions H et V s'affichent (sinon : activer la trame GST dans le récepteur).
- [ ] Mesure d'un point connu : comparer avec Emlid Flow (même point, même canne, même correction).
- [ ] Hauteur : confirmer la valeur à inscrire dans « Décalage récepteur » pour chaque modèle (doit donner la même hauteur au sol qu'Emlid Flow).
- [ ] Export CSV vers le dossier SharePoint/OneDrive du mandat.
- [ ] Coupure volontaire (récepteur éteint, perte réseau) : l'application le signale et les corrections reprennent seules.

## Travail et systèmes de coordonnées

Onglet **Travail** :

- **Nom du levé** : composé par l'écran « Créer un travail » (listes seulement) ; « Modifier le nom » permet la saisie manuelle (cas exceptionnels), avec le gabarit `AAMMJJSECT#NATSS` en gris.
- **Coordonnées planes** : NAD83(SCRS) / MTM 6, 7, 8 (EPSG 2948, 2949, 2950). La projection est vérifiée contre PROJ (écart < 1 mm) et contre Emlid Flow (point d'essai identique au millimètre).
- NAD83 / MTM 6, 7, 8 (EPSG 32186, 32187, 32188) : conversion NAD83(SCRS) → NAD83 (1986) par la grille NTv2 officielle **NA83SCRS** du MRN (14 sous-grilles, `www/grids/na83scrs.js`). Aller et retour identiques à PROJ à moins de 1 mm.
- **Altitudes CGVD28 (HTv2.0, EPSG 10588)** :
  - **modèle HT2_2010v70** (par défaut, standard Arpent-Nord, comme « CGVD28 height » dans Emlid Flow) : `www/grids/ht2_2010v70.js`.
  - modèle HT2_2002v70 (NAD83(SCRS)v4, époque 2002) : `www/grids/ht2_2002v70.js`. Au point d'essai, altitude identique à l'export Flow fait en 2002v70 (200,788).
  - Grilles de Ressources naturelles Canada (PROJ-data), extrait Québec 44,8–63° N, 57–80° O, identiques à PROJ à moins de 1 mm.
  - **séparation fixe du chantier** (N, en m) : altitude = hauteur ellipsoïdale − N.
- Projection MTM vérifiée aussi sur les exemples officiels du *Guide des référentiels géodésique et altimétrique au Québec* (MRNF, 2010).

Mesure :

- **Décalage vertical du récepteur** retenu par modèle (Emlid Reach RX : 0,145 m, valeur d'Emlid Flow).
- La durée est comptée **à partir de la première époque en RTK fixe** : les époques en flottant sont rejetées et n'entrent jamais dans la moyenne.
- Chaque précision (trame GST) est associée à l'époque de la même heure seulement.
- Bouton ✕ pour annuler une mesure en cours.

## Travail écran éteint

Dès que le récepteur est connecté, un **service Android au premier plan** prend le relais (notification « Collecte GNSS ») :

- le lien Bluetooth, la session NTRIP et le relais des corrections restent actifs écran éteint ou application en arrière-plan (verrous processeur et Wi-Fi) ;
- la position (GGA) est envoyée au serveur NTRIP aux 10 s par le module natif, ce qui garde la VRS en vie même si l'interface dort ;
- la notification affiche la solution (RTK fixe, flottant…), le nombre de satellites et le débit des corrections ; son bouton **Arrêter** coupe tout ;
- si le lien Bluetooth se coupe (récepteur trop loin, redémarré), l'application **se reconnecte seule** aux 5 s pendant 15 minutes, sans fermer la session NTRIP ;
- retirer l'application des applications récentes, ou « Déconnecter », arrête le service et libère le récepteur.

Onglet Récepteur, carte « Travail écran éteint » : option « Garder l'écran allumé » et bouton **Autoriser l'arrière-plan** (exclusion de l'optimisation de la batterie, recommandée sur les tablettes Samsung).

## Codes de points et nomenclature (NDA-001)

- **Code (Pcode)** (onglet Mesure) : recherche par numéro, abréviation ou mot (526, GAR, garde), comme « Recherche de codes ». Les 8 derniers codes utilisés restent en raccourci.
- **Description du point** au format `Pcode String.Contrôle` (ex. `526 1.1`) : numéro de ligne (bouton **Nouvelle** = ligne suivante + `.1`) et code de contrôle (.1 à .7). Le contrôle ne vaut que pour un point ; après `.2` (fermer), la ligne suivante est préparée. **Liaisons et calculs** : `_`, 2P, 2PD, 2D, 3PP, 4P, 3C, RECT s'ajoutent à la description.
- **Nom du levé** `AAMMJJSECT#NATSS` (onglet Travail) : vérifié pendant la saisie (date, type, nature, votre code) ; « Créer un travail » l'assemble à partir des listes (code d'arpenteur, contrat, date, secteur, type, nature).
- **Numéros de points** `AJJJSSNNN` (NDA-001 V03, 10.3 ; ex. 605957001) : A = dernier chiffre de l’année, JJJ = jour de l’année, SS = votre code (01 à 99), NNN = 001 à 799 en levé, 800 à 999 en implantation (type 2 du nom du levé, ou son équivalent client) — décision du 2026-12-03 (199 par jour, trop court en levé et en TQC). Le prochain numéro libre du jour est proposé (bouton **Prochain**). Mode « Libre » offert. Année en 0 : chiffre A à inscrire.
- **Secteur** : inscrire un numéro de contrat (AN-26-005) donne le secteur par défaut (A005, NDA-001 5.3).
- **reference.json** (Administration, `01_TRAITEMENT/_SYSTEME`) : se charge depuis l'onglet Travail ; seuls les codes d'arpenteurs et la table des natures sont gardés, **sur l'appareil seulement**. Sans lui : copie publique des natures.
- La liste des codes (`www/js/codes-data.js`) est **générée** à partir de la version publiée de « Recherche de codes » :
  `node tools/maj-codes.js chemin/APP-PCodes/index.html` (dépôt public `Arpent-Nord/APP-PCodes`). À refaire quand la liste change.
- CSV : colonne `Description_code` ajoutée à la fin.

## Travaux (jobs)

- Le **travail en cours** est affiché en permanence sous le titre, dans tous les onglets (nom, date, nombre de points, état). Le toucher ouvre l'onglet Travail.
- **Ouvert / consultation** : seul critère, la **date** du travail (AAMMJJ du nom, sinon date de création). Un travail daté d'aujourd'hui reçoit des points (mesurés, calculés, inscrits, importés, copiés). Un travail d'un autre jour s'ouvre en consultation (liste, inverses, superficies, export, copie de ses points vers le travail du jour) ; pour mesurer, créer un nouveau travail. Le passage à minuit est détecté.
- Onglet Travail : **Ouvrir un travail de l'appareil** (liste avec date et nombre de points) et **Nouveau travail**.
- Les calculs et sélecteurs travaillent dans le **travail en cours** : un point choisi dans un autre travail y est **importé** (avec confirmation) et garde sa **trace d'origine** (`Leve_origine`, `Point_origine` au CSV, conservées même après plusieurs copies). Deux points du même nom ne peuvent pas coexister dans un travail.
- Onglet Points et export CSV : le travail en cours (option « tous les travaux »).

### Export vers Emlid Flow 360 (2026-11-10)

Emlid n'offre pas d'API pour les projets Flow 360 et n'en prévoit pas pour le moment (ticket #444197945570). Les levés passent donc par le « CSV personnalisé » de Flow 360.
- Onglet Points › **Exporter pour Flow 360** → `<travail>_FLOW360.csv` (UTF-8 sans BOM), 42 colonnes dans l'ordre de l'export Flow 360 (`js/flow360.js`).
- Pcode dans `Description` (`Code` vide) ; `Origin` = Global (mesuré) ou Local (inscrit, calculé, importé) ; `Antenna height` = canne + décalage, en m ; `Baseline` en m ; dates « AAAA-MM-JJ hh:mm:ss.s UTC-05:00 » ; `CS name` = « NAD83(CSRS) / MTM zone N + CGVD28 height » ; `Author` = arpenteur (reference.json).
- RMS Est et Nord = précision H retenue / √2 ; `Lateral RMS` = précision H ; position de la base (plan et géographique) et PDOP notés pour les points mesurés à partir de cette version. Laissés vides : Tilt angle, GDOP, satellites par constellation, numéro de série.
- Le même fichier se relit par 1 · Enregistre (lier ou copier).
- Avertissement si le code d'arpenteur (SS) manque : les numéros AJJJSSNNN ne peuvent pas être produits.

## Calculs (COGO) — raccourcis à la Menarp

Onglet **Calculs** : taper le numéro (ou toucher le bouton). Les numéros reprennent ceux de Menarp / Cadarp 2000 (Roger Perreault, Développement Darp), connus de plusieurs arpenteurs.

| N° | Commande | Contenu |
|---|---|---|
| 1 | Enregistre | Inscrire un point (E, N, Z, code) ; importer un fichier (CSV Emlid Flow 360, P,N,E,Z,D ou P,E,N,Z,D) ; récupérer des points d'un autre levé (ex. matin vers après-midi, par 2 · Liste) |
| 2 | Liste | Séquence (1-10, 15…), mesurés ou théoriques, code, levé (en cours, un autre, tous) ; comparaison à une ligne (chaînage, écart, dZ) ; export CSV ; copie vers le levé en cours ou un autre (noms déjà présents ignorés) |
| 3 | Création de points | Commandes de la boîte à outils (mêmes règles que Validation de levé) : **2P** milieu, **2PD** point à une distance sur l'alignement (depuis 1 ou 2, déport), **2D** intersection de 2 distances (− = gauche), **3PP** perpendiculaire, **4P** intersection de 2 droites, **3C** centre du cercle (rayon), **RECT** 4e coin ; et azimut-distance, angle-distance, intersections azimut-azimut et azimut-distance |
| 4 | Inverse | Entre 2 points, en suite 1-2-3-4, en rayonnement 1-2, 1-3, 1-4 ; azimut, distance grille et sol, dZ, pente |
| 7 | Superficie | Polygone fermé : m² grille et sol, ha, pi², acres, périmètre |

- Angles en **DD.MMSS** (45.1230 = 45°12′30″), **degrés décimaux** ou **grades** (400 gon) ; azimuts du nord, sens horaire. Angle + = horaire, − = antihoraire ; déport + = à droite de l'axe, − = à gauche (bouton ± pour le signe).
- **Distances grille ou sol** : facteur combiné = facteur d'échelle MTM (identique à PROJ) × facteur d'altitude R / (R + h). Par défaut, **facteur du secteur de travail** comme Menarp : moyenne des facteurs d'échelle des points du levé × facteur de l'altitude moyenne (h = altitude + N). Aussi : au lieu de chaque calcul, inscrit, ou 1 (aucune correction).
- **Choisir sans taper** : toucher un champ de point vide ouvre le **levé en cours** (recherche par nom, code ou description ; autre levé ou tous ; ordre récents, plus proches de ma position, ou par nom). Bouton **Points** pour les séquences (touchés dans l'ordre), **Codes** pour la bibliothèque de Pcodes, **Saisir au clavier** au besoin.
- **Azimut ou distance par deux points** : inscrire `4-7` (ou bouton **2 pts**) donne l'azimut ou la distance de 4 vers 7 ; `4-7+90` ajoute un angle à l'azimut. La formule du point garde la mention (ex. « Az 90°00′00.0″ (4-7+90) »).
- **Code des points calculés** : 299 PCT (calculé sur le terrain) par défaut ; 300 PCB, 301 PCC ou autre code au choix.
- Rayonnement (option par défaut) : on reste au point de départ ; sinon le nouveau point devient la station (cheminement).
- Les points calculés, inscrits et importés sont **théoriques** (en italique) ; le CSV porte `Type_point` et `Formule` (ex. « 2PD A, B, D 10.000 depuis B » ou « Az-dist de S1, Az 45°00′00.0″, D 10.000 »).

## Levé par codes (strings en direct)

Onglet **Mesure → Levé par codes**. Même mesure que « point par point » (critères, moyenne, corrections) ; seule la description change de façon.

- **Boîtes de codes nommées** (Route, Bâtiment…), ajustables au terrain : « Modifier » → toucher un code pour le remplacer, le retirer ou le déplacer ; « + Code » ; « Nouvelle boîte » ; « Selon la nature » bâtit une boîte avec les codes les plus utilisés dans les levés de même nature (NAT) sur l'appareil.
- **Suivi des strings** à la Leica : toucher un code montre ses lignes (ouvertes, fermées), « + Nouvelle ligne », « Point seul », et les contrôles .1 .2 .3 .5 .4 .6 (combinés .1.3, .1.6, .4.2). La description `Pcode String.Contrôle` se compose seule ; après le point, le contrôle retombe à « Suivant » et une fermeture (.2) prépare la ligne suivante (.1). « Lier aussi à » ajoute une liaison multiple (`526 1.2_526 2.1`).
- **Croquis en direct** aux couleurs des calques Arpent-Nord, avec la position du récepteur et le segment à venir (pointillé) ; Tout, Moi, zoom, numéros ; pincer et glisser.
- **Poursuite** : chaque ligne ouverte attend son prochain point dans le prolongement de ses derniers points (droite, ou cercle des 3 derniers en courbe). Selon ta position, une bande au-dessus de Mesurer propose les 3 lignes les plus probables (« Suggéré 185 L2 · 3,2 m · dans l'axe ») ; un toucher l'active. Rien ne change sans toi ; si deux lignes sont trop proches pour décider, la bande dit « Ambigu ». Une ligne dépassée reste dans la liste.
- **Objectif fixé** : toucher une ligne sur le croquis (étiquettes « 185_2 » le long des lignes) l'active et la fixe comme objectif ; la suggestion se tait jusqu'à « Libérer ».
- **TERMINER / REPRENDRE** : la ligne s'arrête là (plus de point attendu, retirée de la poursuite) ; REPRENDRE la remet en jeu. Sans effet sur le fichier, noté au journal.
- **Anomalies en direct** (moteur de Validation de levé : lignes d'un point, croisements, fermetures courtes, doublons…) ; toucher pour centrer.
- **Outils de correction au toucher**, mêmes règles que Validation de levé : INV PTS, INV LIGNE, FERMER, LIER, DÉLIER, UNIR, DESCR., EFFACER, ANNULER. Seulement dans le travail du jour ; chaque correction garde la valeur d'origine et s'inscrit au journal du travail.
- **Export** (onglet Points → « Exporter le levé ») : `AAMMJJSECT#NATSS.txt` (brut, valeurs d'origine) et `AAMMJJSECT#NATSS_MODIF.txt` (corrigé, sans les points effacés), format P,N,E,Z,D sans en-tête (NDA-001, 6.6 et 10.1), prêts pour Validation de levé et la base de données Survey de Civil 3D.

Le moteur `js/moteur-leve.js` est extrait de Validation de levé par `node tools/maj-moteur-leve.js <index.html de validation-leve>` : relancer après chaque nouvelle version de l'outil de bureau.

## Références liées (travaux et fichiers consultés, hors du levé)

Un travail contient **ses** points (mesurés, calculés). Les autres travaux de l'appareil et les fichiers de points (.txt, .csv) se **lient** au travail, en lecture seule, sans jamais y être copiés.

- **Lier à tout moment** : onglet Travail → Références liées, ou directement dans la fenêtre de choix de points (« + Lier un fichier », « + Inscrire un point connu »), sans quitter l'opération en cours.
- **État par source** (toucher pour changer) : Caché → Visible (croix grises au croquis) → Utilisable (choix des points, calculs, contrôle).
- **Nom d'un point lié** : `point@source` (ex. `631313015@261109A0051EXC63`, `P2@implantation`). Le nom seul suffit s'il est unique parmi les références utilisables ; sinon l'application demande de préciser. Aucun conflit avec les numéros du jour.
- **Contrôle** (onglet Mesure) : choisir le point de contrôle, mesurer. Le contrôle (source, point, description, coordonnées, mesure, ΔE ΔN ΔH ΔZ) est enregistré au travail ; rien n'entre au levé, sauf si « Garder aussi la mesure comme point du levé » est coché. Onglet Points → « Exporter les contrôles » : `<travail>_CONTROLES.csv`.
- **Exception** : « Copier dans le levé » dans la fenêtre de choix (ou 1 · Enregistre → Destination « Copier ») copie un point avec sa trace d'origine.
- **Aperçu avant de lier** : choisir un ou plusieurs fichiers ; pour chacun, l'application montre nom complet, taille, date, premières lignes, points lus, ordre des colonnes détecté (le Nord MTM ≈ 5 000 000 dépasse l'Est), étendue, codes et distance au travail ou à ta position (avertit au-delà de 5 km). Puis Lier, Copier (1 · Enregistre) ou Ignorer.
- Le sélecteur d'Android rouvre le dernier dossier utilisé (clé USB, Téléchargements). Astuce : l'icône « liste » en haut à droite du sélecteur affiche les noms complets et les dates.
- Les fichiers liés restent sur l'appareil ; « Retirer » les efface de l'appareil.

## Implantation (première version : point ou ligne)

Onglet **Mesure → Implantation**.

- **Point** : choisir le point (du travail ou d'une référence liée, ex. `P1@implantation`) ; il n'est pas copié dans le levé.
- **Ligne** : choisir A et B. Sans chaînage, l'écran donne le chaînage et le déport (+ droite / − gauche) de ta position et le ΔZ par rapport à la ligne ; avec un chaînage (et un déport), il guide vers ce point ; « − pas / + pas » avance de station en station.
- **Guidage** : distance, Nord / Est, Avancer / Droite (après quelques pas, selon le sens de la marche), Déblai (couper) / Remblai (remplir) ; cible au centre, l'échelle suit la distance ; « SUR LA CIBLE » sous la tolérance (0,020 m par défaut). Écarts en grille (plan MTM).
- **Mesurer le point implanté** : mesure normale (moyenne, critères) ; numéro d'implantation du jour (800 à 999) ; écarts à la cible notés au point et au travail ; onglet Points → « Exporter l'implantation » : `<travail>_IMPLANTATION.csv`.

## Mes contrats (affectations des arpenteurs)

Si `reference.json` (page Administration) contient `contrats` et `affectations`, l'onglet Travail → « Créer un travail » affiche **Mon contrat** : les contrats auxquels ton code d'arpenteur est affecté à la date du travail (plusieurs périodes possibles pour le fly-in / fly-out ; un seul contrat → choisi d'office). Ordre des listes : 1 code d'arpenteur (codes actifs, gardé sur l'appareil) · 2 contrat · 3 date · 4 secteur (contrat avec nomenclature du client : antenne puis secteur de l'antenne ; contrat NDA en mode WBS : secteurs du contrat ; mode numéro de contrat : secteur par défaut, sans choix) · 5 type · 6 nature (du client ou NDA) · 7 nom du levé en lecture seule, avec l'équivalent NDA-001 dessous · 8 « Créer le travail », actif seulement quand tout est choisi. Le dernier contrat, antenne, secteur, type et nature restent choisis pour le travail suivant. Un nom qui existe déjà sur l'appareil n'est pas recréé : le bouton devient « Ouvrir le travail existant ». Sans contrat affecté (ou sans reference.json), le secteur s'inscrit comme avant. Le travail créé garde son contrat (affiché dans la barre du travail). Ces données restent sur l'appareil, jamais dans le dépôt.

Format attendu dans `reference.json` :

```json
"contrats":     [{ "numero": "AN-26-005", "nom": "HUDL - PONT", "secteur": "A005", "statut": "actif" }],
"affectations": [{ "contrat": "AN-26-005", "ss": "63", "debut": "2026-11-01", "fin": null, "role": "arpenteur" }]
```

`secteur` facultatif (défaut : 1re lettre + 3 derniers chiffres du contrat) ; `fin` vide = en cours ; contrat au statut fermé / archivé / inactif ignoré.

**Nomenclature d'un client** (ex. REM) : un contrat peut porter `"nomenclature"` (gabarit, antennes et secteurs, types et natures du client, chacun avec son équivalent NDA, et `prefixe_archive`). Au terrain, l'arpenteur choisit antenne, secteur, type et nature **du client** et le travail porte le **nom du client** (ex. `260430DSJ5RC163`) : tous les exports (.txt, _MODIF, CSV) gardent ce nom. L'équivalent NDA-001 (ex. `260430RDSJ2INF63`) est calculé pour les plages de numéros et l'archivage ; c'est Gestion des levés qui renomme à l'archivage. Les données du client restent dans reference.json (appareil, SharePoint), jamais dans le dépôt ; `tests/exemple_nomenclature_client.json` est un exemple fictif.

**Contrats WBS** (même structure que `CONTRAT_INFO.json` de Gestion des levés) : `"mode_secteur": "wbs"` et `"secteurs": [{ "code": "RDSJ", "wbs": "DSJ", "description": "…" }]`. En mode WBS, seuls les secteurs déclarés sont offerts (code de 4 caractères = préfixe client/projet + secteur du client, NDA-001 5.3) ; « Secteur du contrat » les liste, et taper le WBS du client (ex. DSJ) dans Secteur donne le code (RDSJ). Un seul contrat actif ou un seul secteur : choisi d'office.

## Corrections par radio (LoRa, UHF) ou modem du récepteur

Onglet Récepteur, carte « Corrections RTK », **Source des corrections** :

- **NTRIP par la tablette** : la tablette reçoit les corrections par Internet et les relaie au récepteur par Bluetooth (fonctionnement habituel).
- **Radio du récepteur** : le récepteur (ex. RS4 en LoRa, Trimble en UHF) reçoit les corrections directement de la base. Son entrée de corrections se règle une fois dans le logiciel du fabricant. La section NTRIP est masquée et ne peut pas être démarrée (pas de double source).
  - Ligne de base : inscrire Est / Nord (et Altitude, facultative) de la base dans le système du travail, ou les prendre d'un point déjà mesuré. Le nom de la base va dans la colonne `Station_base`.
- Pour les deux sources : **alerte d'âge des corrections** (5 s par défaut). La barre d'état passe en orange ; une mesure qui a connu un âge plus élevé est signalée.
- CSV : deux colonnes ajoutées **à la fin** (l'ordre des autres ne change pas) : `Source_corrections`, `Age_corr_max_s`.

## Leica (à valider aux essais)

Pilote « Leica GS07, GS16, GS18 (NMEA) » : sortie NMEA GGA + GST sur le port Bluetooth, configurée une fois dans Captivate.
À vérifier pour chaque modèle : option NMEA sous licence, entrée RTCM par Bluetooth (NTRIP par la tablette),
hauteur de référence du NMEA (comparer à Captivate sur un point connu). La compensation d'inclinaison n'est pas transmise en NMEA.

## Limites connues

- Pas encore de carte (orthophoto, routes), ni d'implantation.
- Trimble : NMEA seulement. Le décodeur GSOF est prévu.

## Feuille de route

1. Calage sur repère, codes (Pcodes), nommage `AAMMJJSECT#NATSS` à partir de `reference.json`, projets préparés au bureau, carte.
2. Validation de levé (2P/2PD/2D) et Contrôle d'implantation directement sur le terrain.
3. Pilote Trimble GSOF, puis autres marques.

## Développement

- Essayer l'interface dans un navigateur : ouvrir `app/src/main/assets/www/index.html` (mode simulation seulement).
- Tests : `node tests/core.test.js`.
- Compilation locale (Android Studio ou SDK Android installé) : `gradle assembleRelease`.

## Calibration de site (onglet Travail)

Même modèle qu'Emlid Flow (localisation) : similitude à 4 paramètres en plan (décalage Est/Nord autour d'une origine, rotation, facteur d'échelle) et décalage ou plan incliné en altitude, appliqués par-dessus la projection MTM et le modèle de géoïde du travail (`www/js/calib.js`, écran `www/js/calib-ui.js`). Validé contre une calibration Flow réelle : ≤ 1 mm en plan et en altitude.

- **Nouvelle par paires** : point connu (référence liée utilisable : fichier du client, « Saisis au terrain ») ↔ point mesuré au GNSS. Moindres carrés : 1 paire = translation ; 2 et plus = 4 paramètres ; altitude : décalage (1-2 paires) ou plan incliné (3 et plus). Résidus en direct, chaque paire activable en plan (P) et en altitude (A). Brouillon gardé sur l'appareil : on peut mesurer entre deux paires.
- **Inscrire des paramètres** : valeurs de l'écran « Paramètres » d'une localisation Flow.
- Chaque enregistrement = nouvelle version (« REM SADB (2) »). La calibration choisie s'applique au travail si son système plan est le même ; la partie altitude, si le modèle d'altitude est le même. Les points notent « EPSG:2950 + CAL nom (version) » et gardent les paramètres utilisés ; l'export Flow 360 inscrit le nom de la calibration comme système.
- **Exporter / Importer** (JSON + résidus CSV) pour passer une calibration d'un appareil à l'autre. Aucune calibration dans ce dépôt.
- **Compléter (nouvelle version)** : repart des paires d'une calibration (de l'appareil ou importée d'un autre projet ou appareil), chacune avec ses coordonnées connues et la position GNSS brute du point mesuré ; on ajoute ou retire des paires et l'enregistrement crée la version suivante. Chaque paire garde sa date de mesure, sa date d'ajout et la version où elle est entrée ; la calibration affiche sa période de mesure (export CSV : colonnes Date_mesure, Ajout, Version_ajout).

## Carte (bouton « Carte » du bandeau)

Carte plein écran du travail, par-dessus n'importe quel onglet (`www/js/carte.js`) : points du travail avec les lignes des codes (couleurs des calques), références liées visibles (croix cyan si utilisables, grises sinon), position du récepteur et sa précision, dans le système du travail (calibration comprise). Zoom à deux doigts, déplacement au doigt, ⌖ centrer sur moi (2e toucher : suivre), ⤢ cadrer le travail / tout, Aa noms des points, Réf. afficher ou masquer les références, recherche par nom ou code.

- **Toucher un point** : fiche (E, N, Z, source ; distance, gisement et ΔZ depuis ma position, en direct) et actions : Implanter, Contrôler (point lié), Point connu (calibration), Copier dans le levé (point lié).
- **Toucher un 2e point** : ligne A→B (gisement, distance H, ΔZ, pente, distance inclinée, ΔE/ΔN), Implanter la ligne, Inverser A↔B.
- Les actions passent par les écrans existants (implantation, contrôle, calibration) ; la carte ne modifie rien elle-même.
- **Sans récepteur branché** : la carte affiche la position approchée de la tablette (GNSS interne d'Android, sinon réseau), point gris avec cercle de précision (« Tablette ±4 m »), et la fiche donne « De moi ≈ (tablette) » en mètres entiers et en degrés. Autorisation de localisation demandée à la première ouverture de la carte sans récepteur ; arrêtée à la fermeture de la carte ou dès que le récepteur donne une position. Cette position ne sert jamais à mesurer, implanter ou calibrer (module natif : `MainActivity.startDeviceLocation`, événement `devloc`).

## Mesure point par point (essai.30, fiche d'essai RS80 du 2026-12-07)

- **Barre d'action fixe** en bas de l'écran Mesure : point, description (ex. `430 1.1`) et gros bouton **Mesurer**, toujours visibles sans défiler (masquée en levé par codes et en implantation, qui ont leur propre bouton).
- **Enregistrement automatique** (critère « Enregistrer automatiquement si les critères sont respectés », coché par défaut) : le point est conservé sans dialogue, avec un message bref (précisions H / V). Le dialogue Conserver / Reprendre / Rejeter n'apparaît que si un critère n'est pas respecté, si l'âge des corrections dépasse le seuil, en implantation ou en contrôle (écarts à voir).
- **Après l'enregistrement** : retour en haut de l'écran, numéro de point incrémenté, code et ligne gardés, contrôle avancé (`.1` début de ligne → point de la ligne), vibration et bip courts.
- **Ligne de base longue** (au-delà du seuil de l'onglet Travail) : avertissement une seule fois par session ; la distance reste dans le résultat et au point.
- **Implantation** : la cible appartient au travail où elle a été choisie ; ouvrir ou changer de travail la vide.

## Fiabilité des données (lot 1, fiche d'essai RS80 du 2026-12-07)

- **Code enregistré = code affiché (E.1)** : un code tapé dans la recherche est appliqué s'il est sans ambiguïté (numéro exact « 211 », abréviation exacte « POE », ou un seul résultat), sinon **Mesurer est bloqué** (« Choisir le code dans la liste »). La barre Mesurer affiche la description et l'abréviation ; la description est figée au moment de Mesurer et montrée dans le résultat (« Description enregistrée »).
- **Numéros (E.2)** : en levé, 001–799 ; 800–999 seulement en implantation. Quitter l'implantation ou mesurer en levé remet le numéro dans la plage du levé.
- **Implantation (C.1–C.4)** : cible vidée à l'ouverture ou au changement de travail (le mode Implantation se referme) ; seuls les points du travail courant et des références liées (utilisables) à ce travail sont acceptés ; garde-fou « Cible éloignée » au-delà de la distance max. (2 km par défaut, réglable) qui bloque la mesure ; cible affichée avec sa source et son travail.
- **Onglet Points (E.3)** : colonnes Code (avec abréviation) et Description (Pcode String.Contrôle) ; ✎ corrige la description d'un point, l'ancienne valeur est gardée (trace, étiquette « corrigé »).
- **Déposer au bureau (F.1–F.6)** : onglet Points, bouton « Déposer au bureau (OneDrive) » : le levé brut (`<levé>.txt`) et le corrigé (`<levé>_MODIF.txt`, toujours produit, identique au brut sans correction) partent **ensemble** par le partage Android, directement à l'application OneDrive (le Disque Google n'est pas proposé ; sans OneDrive, sélecteur de partage sans le Disque Google). Points triés par numéro. Boîte de dépôt rappelée (réglable) ; message de confirmation au retour. « Enregistrer le levé sur l'appareil » reste offert. Notes techniques dans « Détails des fichiers ». Module natif : `DepotProvider` (fichiers du cache lus par le partage) et `MainActivity.shareFiles`.

## Mesure fluide et documents du contrat (essai.31)

- **Lot 2** : critères repliés (résumé visible : durée, époques, précisions, fixe, auto) ; canne, décalage et note repliés sous le point ; bouton **Sans ligne** (description = code seul, ex. `430`) ; touches F1 Mesurer (selon le mode : point, levé par codes, implantation), F2 Conserver, F3 Carte, F4 Implantation, Échap Rejeter (RS80, TSC5, clavier).
- **Documents du contrat (G)** : bouton « 📄 Documents du contrat » sous « Mon contrat » (Créer un travail) et dans « Travail en cours ». Ouvre l'adresse `contrats[].liste_consultation` de reference.json (liste de consultation M-005, SharePoint) dans Excel ou le navigateur ; jamais construite par l'application. Sans adresse : bouton grisé, « Liste de consultation pas encore publiée — demander au responsable des registres ». Sans réseau : message clair.

## Bloquants de l'essai RX + Can-Net (essai.32, lot 5, essai du 2026-12-08)

- **Hauteur de canne (K.8)** : bouton « Canne 1,800 m » toujours visible au bas de l'écran Mesure, aussi en Implantation ; un toucher la change. Elle est demandée à la création et à l'ouverture d'un travail. Une hauteur à 0 demande une confirmation (bouton rouge). Elle est écrite avec chaque point (colonnes Hauteur_canne, Decalage_recepteur). Pour corriger après coup : onglet Points, bouton « canne » sous l'altitude ; l'altitude est recalculée, la trace est gardée, et la correction peut s'appliquer à tous les points du travail mesurés avec la même hauteur.
- **Jamais 0 à la place d'une coordonnée (K.1)** : sans système plan (« Géographiques seulement »), l'implantation et le contrôle sont refusés avec « Système plan non choisi — Travail → Système de coordonnées ». Un bandeau rouge le rappelle dès qu'un fichier de référence est lié ou que l'implantation est ouverte (K.5).
- **Garde-fou (K.2)** : un écart de plus de 100 m (réglable, « Écart anormal au-delà de ») bloque l'enregistrement.
- **RTK fixe (K.3)** : implanter ou contrôler sans RTK fixe demande une confirmation, et la solution est notée avec la mesure.
- **Résultat d'implantation et de contrôle (J.1, J.2, J.5)** : en tête du dialogue, l'écart au point visé (H, Nord/Sud, Est/Ouest, déblai/remblai) et le verdict « Conforme » ou « Hors tolérance », selon les tolérances H et V de l'implantation ; la qualité de la mesure suit.
- **Code du point implanté (J.3)** : le Pcode du point visé, sans ligne, modifiable dans le dialogue (✎). Le code et la ligne de l'écran Mesure restent intacts.
- **Point relié à sa cible (J.4)** : cible, coordonnées théoriques, écarts, verdict, tolérances et solution gardés avec le point et dans les exports _IMPLANTATION.csv et _CONTROLES.csv.
- **Carte (H.1, I.1, H.9)** : avec un récepteur branché, le GPS de la tablette n'est plus démarré ; sans système plan, la carte le dit. La fiche d'un point affiche « Point 4 » d'abord, le code ensuite.
- **Guidage (H.5)** : cercles à 10 cm et à 2 cm près de la cible, vibration à l'entrée dans la tolérance.
- **En-tête (J.6)** : « Aucune donnée depuis X s ».
- **M.1** : la liste des points est rechargée à chaque changement de travail. **M.2** : « Déposer au bureau » grisé quand le travail n'a aucun point.
