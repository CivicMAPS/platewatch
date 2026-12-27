-- Offence 621: stopped contrary to a no parking sign (owner 27/12/2026), issued under hand-off
-- contract 1.3. The change only widens the allowed codes, so the previous server still runs on it.
alter table infringements drop constraint if exists infringements_offence_code_check;
alter table infringements add constraint infringements_offence_code_check check (offence_code in ('701', '702', '728', '621'));
