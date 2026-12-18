-- Pause the kitchen shifts in the arrangement until there are enough people.
-- Same as "השבתה זמנית" on each kitchen slot under סידור ← הגדרת משמרות.
-- Nothing is deleted: the slots, their assignments and availability stay in the database.
update public.shift_templates
set is_active = false
where grp = 'kitchen' and is_active;

-- To bring them back, press ↺ on each slot in the settings page, or run:
-- update public.shift_templates set is_active = true where grp = 'kitchen';
