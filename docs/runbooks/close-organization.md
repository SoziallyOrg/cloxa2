# Einde dienst: een organisatie sluiten

Eigenaarsbeslissing (2026-12-10): aan het einde van de dienst sluit de operator de
organisatie. Niemand klokt dan nog, kiosken stoppen, er komen geen uitnodigingen of
wijzigingen meer bij. De **eigenaar en beheerders** blijven **30 dagen** kunnen lezen en
exporteren om hun ondertekende export te nemen. Daarna worden de namen en
contactgegevens **automatisch** verwijderd (elke nacht; de uren blijven met alleen een
nummer bestaan zodat de ketens kloppen). **Een jaar na het sluiten wordt alles
automatisch gewist** (sectie 5). Eerder alles wissen kan alleen op uitdrukkelijk
verzoek, met de hand (onderaan).

Alles draait met `pnpm ops` op je eigen machine (zie `docs/deploy.md` §10).

## 1. Voorbereiding met de klant

1. Spreek de einddatum af. Vraag dat iedereen die offline geklokt heeft de app opent met
   internet (een registratie die nog op de telefoon staat, gaat na het sluiten verloren)
   en dat open diensten vooraf gecorrigeerd zijn.
2. De klant maakt **eerst een export** van de hele periode: per venster van maximaal 62
   dagen, ondertekend (Meer → Exports). Bewaar de bestanden bij de klant; wij houden er
   geen kopie van.
3. Controleer dat de verwerkersovereenkomst de afspraak over teruggave en wissen bevat.

## 2. Sluiten

Eerst zonder `--confirm`: het commando toont naam, aantallen (leden die geschorst
worden, kiosken, uitnodigingen, open diensten) en wijzigt niets.

`pnpm ops close-org <organisatie-id> --env-file ../../.env.ops`

Controleer de naam en de aantallen. Sluit dan echt, met de exacte naam (hoofdletters
tellen) en eventueel je naam als label:

`pnpm ops close-org <organisatie-id> --name "Exacte naam" [--by "Jouw naam"] --confirm --env-file ../../.env.ops`

Voor iets anders dan je lokale stack typ je de host over. Het commando schorst alle
leden behalve actieve eigenaars en beheerders, meldt logins af die nergens anders
werken, trekt alle kiosken en koppelcodes in, sluit openstaande uitnodigingen (elke
uitnodiging krijgt zelf ook een regel `member.invitation_revoked`) en zet één regel
`organization.closed` in het activiteitenlog (alleen aantallen). Er wordt niets gewist.
Een organisatie die al gesloten is, weigert het.

Terugdraaien kan niet met een commando. Per vergissing gesloten? Zet de leden met de
hand terug op `active` (de lijst staat in de back-up van vóór het sluiten), koppel de
kiosken opnieuw en haal de sluiting weg als `postgres` in de SQL-editor, in één
transactie:
`alter table public.organizations disable trigger a_refuse_when_org_closed;`, dan
`update public.organizations set closed_at = null, closed_by = null where id = '<id>';`,
dan het trigger weer aanzetten (`enable trigger`). De leden en kiosken eerst herstellen
moet óók met die trigger uit op de betreffende tabellen. Zeldzaam, liefst met een tweede
paar ogen.

## 3. De 30 dagen

- Eigenaar en beheerders loggen gewoon in en zien bovenaan een melding: gesloten op
  {datum}, downloaden kan tot {datum}. Lezen, exporteren en een inzage-export van een
  persoon kunnen; wijzigen niet (de database weigert elke schrijfactie).
- Medewerkers en leidinggevenden kunnen niet meer inloggen in de app: ze zien "Deze
  organisatie is gesloten". Medewerkers houden wel de knop "Download al mijn gegevens"
  (hun eigen gegevens, JSON), zoals alle medewerkers hun eigen gegevens kunnen zien.
- Zet de einddatum van de 30 dagen (staat in de uitvoer van het commando en in de
  melding) in je agenda.
- Na een restore van een back-up is de organisatie weer open: zie
  `docs/runbooks/restore.md` (`organization.closed` opnieuw draaien).

## 4. Na 30 dagen: namen automatisch weg

Elke nacht (01:45 UTC, pg_cron-job `cloxa-anonymise-closed`) maakt
`private.run_org_anonymisation()` bij elke gesloten organisatie de namen weg waarvan de
30 dagen om zijn (hoogstens 10 per nacht). Je hoeft niets te doen en er is geen knop;
het is dezelfde beslissing als het sluiten. Per organisatie in één transactie, veilig om
opnieuw te draaien.

- **Weg:** namen (medewerkers worden "Voormalig medewerker xxxxxx"; locaties, kiosken en
  de organisatie zelf), medewerkerscodes, PIN's, e-mails van uitnodigingen, vrije tekst
  bij correcties, moduledata en -instellingen, de ondertekende exports (daar staan namen
  in), de pilotaanvraag (contactpersoon) en alle logins die nergens anders lid zijn
  (inclusief e-mail en sessies). Eigenaar en beheerders kunnen daarna niets meer zien of
  exporteren. Ook een login die alleen via een uitnodiging aan de organisatie hing,
  wordt gewist. Een login die ook in een andere organisatie werkt blijft bestaan (alleen
  het lidmaatschap hier gaat). Bij een gewiste login gaan ook zijn regels in het eigen
  logboek van het inlogsysteem (`auth.audit_log_entries`: e-mail, IP-adres) weg. Andere
  organisaties blijven onaangeroerd, op één punt na: staat de login nog in een
  ingetrokken of anoniem gemaakte uitnodiging van een andere (open) organisatie, dan
  wordt daar alleen het `user_id` van die uitnodiging leeggemaakt, anders kan de login
  niet weg. Is die andere organisatie gesloten, dan blijft de login bestaan.
- **Blijft:** de registraties (klokacties), het activiteitenlog, roosters en correcties
  zonder tekst, als rijen met alleen id's. Beide hash-ketens kloppen daarna nog; er komt
  één regel `organization.anonymised` bij (alleen aantallen).
- **Let op, locatiepunt:** staat bij de organisatie locatie-vastlegging aan, dan staat
  bij een klokactie één punt. Dat punt zit in de hash van de registratie en blijft dus
  staan. De data zijn daarna gepseudonimiseerd (id's, tijden, locaties) en niet strikt
  anoniem (tot ze na een jaar worden gewist, sectie 5): zeg dat zo in de
  verwerkersovereenkomst en de DPIA. Echt alles weg kan alleen met het handmatige wissen
  hieronder.
- **Zien:** `pnpm ops org-status <organisatie-id>` toont open, gesloten (met de
  einddatum van de 30 dagen), namen verwijderd of gewist, met de data. Een mislukte
  nacht schrijft `organization.anonymise_failed` (alleen een telling) en probeert de
  volgende nacht opnieuw; zie
  `select jobname, status, return_message from cron.job_run_details ...` (deploy.md §6).
- De werklijst is `select * from private.closed_organizations_past_grace();` (als
  `postgres`). De nachtelijke bewaartermijn-job (`run_retention`) slaat gesloten
  organisaties over.
- Terugdraaien kan niet (alleen een back-up van maximaal 7 dagen oud, zie hieronder).

## 5. Na een jaar: alles automatisch wissen

Elke nacht (02:00 UTC, pg_cron-job `cloxa-purge-closed`) wist `private.run_org_purge()`
alle gegevens van een organisatie waarvan het sluiten een jaar geleden is, hoogstens 10
per nacht, en alleen als de namen al weg zijn (anders weigert het: `not_anonymised`).
Per organisatie in één transactie, veilig om opnieuw te draaien.

- **Wissen:** alle registraties, het activiteitenlog, correcties, roosters, medewerkers,
  locaties, kiosken, modules, de hash-ketens en hun controlegegevens. Een controle aan
  het einde weigert (en draait alles terug) als er in een tabel met `organization_id`
  nog rijen overblijven, ook voor tabellen die later worden toegevoegd.
- **Blijft:** één rij in `organizations` als grafsteen: id, gesloten-op, namen-weg-op en
  gewist-op. Geen naam, geen operatorlabel. De rij blijft gesloten (niemand kan erin
  schrijven). Er komt geen regel in het activiteitenlog van die organisatie (dat is dan
  weg): `private.purge_log` bewaart per wissing het organisatie-id, het tijdstip en
  aantallen per tabel, zonder persoonsgegevens (alleen `postgres` ziet het).
- **Toegestaan door:** een rij in `private.purge_bypass` voor precies deze transactie.
  Die opent alleen het verwijderen van rijen van deze ene organisatie, niet het wijzigen
  van geketende rijen en niet een andere organisatie; er is geen instelling voor.
- **Zien:** `pnpm ops org-status <organisatie-id>`. Een mislukte nacht schrijft
  `organization.purge_failed` en probeert opnieuw. De werklijst is
  `select * from private.closed_organizations_past_purge();`.
- **Fouten zien:** de nachtelijke taken zelf melden alleen een waarschuwing. De
  ketencontrole (`private.run_integrity_check`, `cloxa-integrity`, 02:30 UTC en de
  deploystap) mislukt als een organisatie meer dan 3 dagen na de einddatum nog niet is
  geanonimiseerd of gewist ("organization <id> is still not anonymised/purged 3 days
  after it was due", alleen een id). Los eerst de oorzaak op (de waarschuwing staat in
  het Postgres-log; `organization.anonymise_failed` en `organization.purge_failed` staan
  in het activiteitenlog van die organisatie, alleen voor `postgres`); de taak probeert
  het elke nacht opnieuw en zet een organisatie die faalde achteraan, zodat die de
  andere niet ophoudt.
- De ketencontrole slaat een organisatie over waarvan de wissing loopt (adviesslot 1012)
  en een gewiste, zodat er geen vals alarm komt en er geen controleregels van een
  grafsteen overblijven.
- Daarna staan de gegevens nog tot 7 dagen in oudere back-ups (zie hieronder).

## Back-ups

Supabase Pro bewaart de dagelijkse back-ups 7 dagen en wij maken geen extra kopie. Ook
na het verwijderen van de namen of het wissen staan de gegevens dus nog tot 7 dagen in
oudere back-ups en verdwijnen daar vanzelf. Zeg dat tegen de klant. Een restore binnen
die 7 dagen brengt alles terug (`restore.md`): draai dan het verwijderen van de namen of
het wissen opnieuw.

## Volledig wissen vóór de automatische stappen (alleen op uitdrukkelijk verzoek)

Normaal is het automatische verwijderen van de namen (30 dagen) en het wissen (een jaar)
genoeg. Wil de klant echt alles eerder weg en is dat afgestemd, dan draai je dezelfde
twee stappen met de hand, in de volgorde en met dezelfde controles als de nachtelijke
taken, in plaats van de beveiligingen uit te zetten. Dat kan alleen voor een organisatie
die al gesloten is (`pnpm ops close-org`, sectie 2). Je doet het als `postgres`, met
`psql` in één sessie (`psql "<connection string>"`), **nadat je het eerst op een lokale
kopie hebt geprobeerd** (`supabase db reset`, zelfde organisatiestructuur):

1. Verifieer dat de klant zijn export heeft. Noteer het organisatie-id en de datum in je
   register (geen persoonsgegevens).
2. **Oefen eerst**, in één transactie die je terugdraait:

   ```sql
   begin;
   select private.anonymise_organization('<id>', closed_at + interval '31 days')
     from public.organizations where id = '<id>';
   select private.purge_organization('<id>', private.closed_purge_at(closed_at))
     from public.organizations where id = '<id>';
   -- controleer de aantallen die terugkomen; de andere organisaties houden hun aantallen
   select state, purged_at from public.rpc_admin_organization_status('<id>');
   rollback;
   ```

3. Klopt dat, dan herhaal je precies dezelfde instructies met `commit;` in plaats van
   `rollback;`. De tijdstippen zijn de grenzen van de nachtelijke taken: dezelfde
   weigeringen en dezelfde controle "nergens blijft een rij over" gelden dus ook hier.
4. Wat overblijft is de grafsteen (id en data, geen naam; sectie 5) en één regel in
   `private.purge_log`. Logins die nergens anders lid zijn zijn al gewist bij stap 1.
   Controleer met `supabase/snippets/verify_all_chains.sql` dat de andere organisaties
   nog kloppen.

Zet hier nooit `session_replication_role = replica` of `disable trigger` voor aan: de
functies hierboven zijn het enige pad dat de append-only-ketens en de sluiting mag
passeren, en alleen binnen hun eigen transactie voor die ene organisatie.
