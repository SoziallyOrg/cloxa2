# Backup terugzetten (restore)

Cloxa gebruikt alleen de dagelijkse backups van Supabase Pro (eigenaarsbeslissing
2026-12-10: geen PITR, geen tweede kopie). Pro bewaart ze 7 dagen; kijk het na onder
Database → Backups.

## Wat een restore doet

- Hij vervangt **het hele project**: alle klanten (alle organisaties), alle logins
  (`auth`), beveiligingsapps, cron-jobs en migraties, zoals ze waren op het moment van
  de backup. Eén klant apart terugzetten kan niet.
- Alles van na de backup is weg, voor iedereen: registraties, correcties, uitnodigingen,
  nieuwe logins en beveiligingsapps, exports.
- Ook intrekkingen van na de backup (afmeldingen, MFA-resets, ingetrokken kiosks en
  uitnodigingen, uit dienst) worden ongedaan gemaakt. Na een incident kan zo een sessie
  van een aanvaller of een ingetrokken tablet weer binnen. Stap 1, 5 en 7 vangen dat op.
- Prikmomenten die een telefoon offline bewaarde en na de backup al verstuurde, komen
  **niet opnieuw**: de telefoon wist ze zodra de server ze aannam. De kiosk bewaart
  niets offline. Die uren moeten via een correctie terugkomen.
- Restore dus alleen als de data echt stuk of weg is, nooit om één fout recht te zetten
  (daarvoor zijn correcties). Dataverlies is een incident: volg ook
  [incident-response.md](../incident-response.md) (klant binnen 48 uur).

## Stappen

1. **Vastleggen vóór de restore** (als de database nog werkt), als `postgres` in de
   SQL-editor. Bewaar de uitvoer als CSV buiten git, met datum en uur.
   - [`supabase/snippets/verify_all_chains.sql`](../../supabase/snippets/verify_all_chains.sql):
     per organisatie het aantal rijen, de kop van elke keten en de laatste registratie.
   - De laatste migratie:
     `select version, name from supabase_migrations.schema_migrations order by version desc limit 5;`
   - De beveiligingsacties sinds de backup (`<backup-tijd>` in UTC). Na de restore staan
     ze nergens meer, ook niet in het activiteitenlog:

     ```sql
     select organization_id, actor_user_id, action, entity, entity_id, metadata,
            created_at
     from public.audit_log
     where created_at >= '<backup-tijd>'
       and action in ('member.signed_out_everywhere', 'member.invitation_revoked',
                      'kiosk.revoked', 'kiosk.device_paused',
                      'employee.offboarded', 'employee.updated',
                      'auth.mfa_reset', 'organization.closed')
     order by created_at;
     ```

   - `pnpm ops reset-mfa` staat als `auth.mfa_reset` in de lijst (entity_id =
     membership; zoek de login via `public.memberships.user_id` en noteer het
     e-mailadres uit `auth.users` nu al), behalve voor een login zonder lidmaatschap.
     `delete from auth.sessions` komt niet in het activiteitenlog: haal die uit het
     interne register ([incident-response.md](../incident-response.md), stap 6).
2. **App stoppen**, zodat er niets meer bijkomt dat toch verloren gaat:
   `cd ~/cloxa && docker compose -f deploy/docker-compose.yml stop app`. Zet een korte
   melding naar de klanten (mail/telefoon).
3. **Restore**: Supabase-dashboard → Database → Backups → kies de backup → Restore.
   Noteer welke backup (datum, uur) en wanneer je begon en klaar was. De app blijft uit
   tot stap 6. Start tot dan ook **geen** deploy of rollback in GitHub: die zetten de
   app aan, en dan werken ingetrokken tablets en sessies weer.
4. **Migraties**: vergelijk de laatste migratie met stap 1 en met `supabase/migrations`.
   Ontbreken er, pas ze dan toe **zonder de app te starten**, vanaf je eigen computer.
   Zet de repository op de release die in `~/cloxa/CURRENT_TAG` staat
   (`git checkout v…`) en gebruik het adres van de _session pooler_ (Supabase →
   Connect). In PowerShell:

   ```powershell
   $env:DATABASE_URL = Read-Host "Adres van de database"
   pnpm --filter @cloxa/web db:migrate
   pnpm --filter @cloxa/web db:migrate --check
   Remove-Item Env:DATABASE_URL
   ```

   Het laatste `--check` moet `0 to do` zeggen en dat de vijf taken ingepland zijn.

5. **Intrekkingen opnieuw doen, vóór de app start**. Werk de lijst van stap 1 af:
   - `employee.offboarded` met `sessions_revoked` groter dan 0: de login had geen andere
     werkgever en is afgemeld; doe dat opnieuw voor `employees.user_id` van `entity_id`,
     zoals hieronder.
   - `member.signed_out_everywhere` en elke `delete from auth.sessions`: opnieuw
     afmelden, als `postgres` in de SQL-editor:
     `delete from auth.sessions where user_id = '<metadata->>user_id>';` (of alles,
     zoals toen). Ververstokens verdwijnen mee.
   - Elke `auth.mfa_reset` uit de lijst en elke `pnpm ops reset-mfa` uit het interne
     register (login zonder lidmaatschap): `pnpm ops reset-mfa` opnieuw draaien voor
     hetzelfde e-mailadres (genoteerd in stap 1).
   - Elke `organization.closed` uit de lijst: de organisatie is na de restore weer open,
     met werkende kiosken en sessies. Draai
     `pnpm ops close-org <organisatie-id> --name "<naam>" --confirm` opnieuw
     (`docs/runbooks/close-organization.md`; de 30 dagen tellen vanaf dan) en meld de
     eigenaar dat de oorspronkelijke sluitingsdatum verschuift.
   - Elke wisverzoek van een pilotaanvrager uit het register van de laatste 7 dagen
     (`docs/runbooks/operator.md`): `pnpm ops forget-request <aanvraag-id> --confirm`
     opnieuw draaien voor elk id, want de aanvraag komt met de restore terug.
   - Elke `kiosk.revoked`: trek de tablet opnieuw in, als `postgres` in de SQL-editor
     (het `entity_id` uit de lijst). Sla de tablets en uitnodigingen over van een
     organisatie die je net opnieuw sloot: die zijn dan al ingetrokken.

     ```sql
     with revoked as (
       update public.kiosk_devices
       set status = 'revoked', secret_hash = null, paused_until = null
       where id = '<entity_id>' and status = 'active'
       returning id, organization_id, site_id
     ), codes as (
       delete from private.kiosk_pairing_codes where device_id = '<entity_id>'
     )
     select private.write_audit(organization_id, 'kiosk.revoked', 'kiosk_device', id,
                                jsonb_build_object('site_id', site_id))
     from revoked;
     ```

   - Elke `member.invitation_revoked`: trek de uitnodiging opnieuw in. Dit zet zelf een
     regel in het activiteitenlog:

     ```sql
     select private.close_invitation(invitation, 'revoked')
     from public.invitations as invitation
     where invitation.id = '<entity_id>' and invitation.status in ('pending', 'linked');
     ```

   - Volgt de restore op een beveiligingsincident, meld dan iedereen af:
     `delete from auth.sessions;`.
6. **App starten**:
   `cd ~/cloxa && TAG=$(cat CURRENT_TAG) docker compose -f deploy/docker-compose.yml up -d app`
7. **Meteen daarna, vóór je meldt dat Cloxa terug werkt**: de rest van de lijst kan
   alleen in `/manage`, door de eigenaar of beheerder van die organisatie. Bel hen en
   laat het samen meteen opnieuw doen:
   - `kiosk.device_paused` (een pauze van 15 minuten na te veel foute pincodes):
     nakijken of de tablet nog vertrouwd is, en hem anders intrekken via
     `/manage/meer/kiosks`.
   - `employee.offboarded`: de medewerker opnieuw uit dienst zetten.
   - `employee.updated`: nakijken of de wijziging (bv. rol of status) er nog is.

## Controles na de restore

- [ ] **Intrekkingen** uit stap 5 en 7 zijn allemaal opnieuw gedaan (afvinken per regel
      van de lijst uit stap 1).
- [ ] **Ketens**: draai `verify_all_chains.sql` opnieuw en bewaar de uitvoer.
  - `clock_broken_id` en `audit_broken_id` zijn overal leeg (null), en `*_rows` is
    gelijk aan `*_head_length`. Zo niet: [integrity.md](integrity.md).
  - Vergelijk met stap 1: per organisatie is `*_rows` gelijk of kleiner. Het verschil is
    wat verloren ging; `clock_last_at` (na) tot het moment van de restore is het venster
    zonder gegevens.
- [ ] **Cron-jobs** staan er en zijn actief:
      `select jobname, schedule, active from cron.job;` (alle vijf, zie
      [deploy.md](../deploy.md) §6). Na de eerstvolgende nacht:
      `select job.jobname, run.status, run.start_time from cron.job_run_details as run join cron.job as job using (jobid) order by run.start_time desc limit 5;`
- [ ] **Inloggen met MFA**: log in op `https://cloxa.app/manage` met een account waarvan
      jij de beveiligingsapp hebt. Lukt de tweede stap, dan werken logins en MFA.
- [ ] **Exportsleutels**: `https://cloxa.app/.well-known/cloxa-export-keys.json` toont
      de huidige sleutel en de oude uit `EXPORT_VERIFY_KEYS`. (De sleutels staan in de
      omgeving van de app, niet in de database, maar kijk het na.)
- [ ] `https://cloxa.app/healthz` antwoordt en HQ toont geen nieuwe fouten.

## Daarna: de klanten

Per organisatie, feitelijk: van wanneer tot wanneer gegevens ontbreken (uit de
vergelijking hierboven), en wat ze moeten doen:

- Medewerkers en leidinggevenden voeren de uren van dat venster opnieuw in via een
  correctie.
- Uitnodigingen en nieuwe logins van na de backup opnieuw doen; wie toen een
  beveiligingsapp instelde, krijgt een `pnpm ops reset-mfa` (zie
  [deploy.md](../deploy.md)).
- Exports van na de backup staan niet meer in Cloxa; het gedownloade bestand blijft
  verifiëren met de publieke sleutel.

Noteer de restore in het interne register
([incident-response.md](../incident-response.md), stap 6).

## Oefenen (restore drill)

Nooit op productie: een restore raakt alle klanten.

1. Gebruik een apart Supabase-testproject (Pro, zelfde regio) met testgegevens, geen
   echte personen. Biedt het dashboard "restore naar een nieuw project" aan, dan mag je
   ook dat gebruiken.
2. Draai `verify_all_chains.sql` en bewaar de uitvoer. Wacht op de volgende dagelijkse
   backup en noteer het uur.
3. Maak na de backup nog een paar registraties.
4. Volg de stappen en controles hierboven.
5. Klopt het? Na de restore is de uitvoer gelijk aan die van stap 2 en zijn de
   registraties van stap 3 weg. Noteer de datum, hoe lang het duurde en wat opviel, en
   vink de restore-oefening af in [deploy.md](../deploy.md) §9.
