# DPIA input for customers

Input for an employer's own data protection impact assessment (DPIA) of Cloxa. The
employer is the controller and decides whether a DPIA is needed and what it concludes.
Legal notes mark a DPIA as likely for systematic monitoring of employees; that is our
inference, not a confirmed rule (`docs/legal-notes.md`). This is not legal advice.

Source of truth for retention, sub-processors and data categories:
`packages/i18n/src/legal.ts` (privacy statement sections `bewaartermijn` and
`ontvangers`, DPA annexes 1 to 3). `packages/i18n/src/dpia-input.test.ts` fails when the
two tables below drift from it. Change legal.ts first, then this file.

## 1. Processing described

- Purpose: record working time factually (start, stop, breaks), plan, correct, export.
  Cloxa does not calculate wages, pay or legal outcomes.
- Roles: employer is the controller; Cloxa is the processor, acting on the employer's
  instructions (DPA).
- Data subjects: employees, managers and admins, including students, flexi workers and
  interim workers when those optional modules are on.

## 2. Data categories

- Identity and role: name, staff number, statute, language, role, linked sites, login
  e-mail (only who logs in), invitations.
- Time: planned hours, start/stop/break events with server time and, separately, the
  device time; kiosk tablet used; corrections with reason; audit log.
- Kiosk code: stored only as a hash. A wrong code leaves a row in the audit log (person,
  tablet, time; never the code), kept as long as the time records.
- Kiosk screen: everyone in front of the tablet sees the names of that location. The
  employer chooses per tablet whether it also shows who is working or on a break (the
  default) and for how long (ADR 019). Customers can stand there: a point to weigh.
- Exports made by the employer; data of optional modules.
- Optional, only if the employer switches it on: the choice on site or at home at
  clock-in (telework module).
- Abuse protection at login: hash of IP address and e-mail, about 24 hours.
- Not processed: biometrics, GPS or any continuous location.

## 3. Data flows

1. The employee clocks in on the app or a kiosk tablet. The request goes over HTTPS to
   the Cloxa server (Hostinger, EU), which writes to the database (Supabase, EU
   Frankfurt).
2. A start, stop or break can wait on the device while offline and syncs later. The
   server clock decides the recorded time.
3. Managers and admins read and correct through the web app. Corrections are appended;
   nothing is overwritten.
4. Login codes and invitations are sent by e-mail (Hostinger e-mail).
5. The employer exports files; employees can download their own data.

## 4. Retention

<!-- generated-check:bewaartermijn -->

| Data                                                                     | Retention                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gegevens van medewerkers, tijdsregistraties en de bijbehorende logboeken | Zolang iemand in dienst is. Na het vertrek minstens 5 jaar na de laatste registratie (of de langere termijn van de werkgever). Daarna halen we de naam en de andere persoonsgegevens weg: de uren blijven zonder naam bewaard.                                                                                          |
| Als een werkgever stopt met Cloxa                                        | De werkgever kan de gegevens nog 30 dagen bekijken en exporteren. Daarna verwijderen we de namen en contactgegevens: de registraties blijven alleen met een nummer bewaard. Een jaar na het einde van de dienst verwijderen we alles. Back-ups bij onze databaseleverancier verdwijnen volgens hun eigen bewaartermijn. |

A leaving employee can keep downloading their own data until it is anonymised.

## 5. Sub-processors

<!-- generated-check:ontvangers -->

| Partij             | Waarvoor                                      | Waar                   |
| ------------------ | --------------------------------------------- | ---------------------- |
| Supabase           | De database en het inloggen                   | EU (Frankfurt)         |
| Hostinger (server) | De server waarop de website en de app draaien | Datacenter in de EU    |
| Hostinger (e-mail) | E-mails verzenden                             | EU (nog te bevestigen) |

Cloudflare Turnstile appears only on the public pilot request form, not for employees.
Locations marked to be confirmed are still open in legal.ts.

## 6. Risks and measures

| Risk                               | Measure                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| Another organization sees the data | Row-level security by organization on every table; cross-tenant tests in the database            |
| A manager account is taken over    | Managers and admins need a second step (passkey or authenticator app), enforced in the database  |
| Records are changed afterwards     | Registrations and the log are append-only and hash-chained; corrections are added                |
| Wrong time recorded                | The server clock is authoritative; device time is kept only as extra information                 |
| Monitoring beyond clocking         | No biometrics, no GPS, no continuous tracking; telework choice only if switched on               |
| Employees cannot see what is kept  | Own hours always visible; full download of own data; managers' changes are shown to the employee |
| Data kept too long                 | Retention above, then anonymisation                                                              |
| Abuse of login                     | Rate limits; hashed abuse codes kept about 24 hours                                              |
| Transfer outside the EU            | Hosting in the EU; any other location is listed in the sub-processor table before use            |

## 7. For the employer to decide

Legal basis, purpose wording, whether a DPIA is required, consultation of employee
representatives, and the work-regulations text (Cloxa offers a draft under Manage >
More > Tekst voor je medewerkers). Questions to Cloxa: see the privacy statement.
