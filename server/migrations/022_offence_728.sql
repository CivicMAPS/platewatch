-- Offence 728: parked in a permit zone without a valid permit (owner 15/12/2026), issued under
-- infringement hand-off contract 1.2 (docs/INFRINGEMENT-CONTRACT.md). 701 and 702 are unchanged.
alter table infringements drop constraint if exists infringements_offence_code_check;
alter table infringements add constraint infringements_offence_code_check check (offence_code in ('701', '702', '728'));
