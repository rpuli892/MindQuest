alter table public.quest_worlds
  drop constraint if exists quest_worlds_category_key;

insert into public.quest_worlds(id, title, category, description, sort_order) values
  ('orbit-of-numbers', 'Orbit of Numbers', 'Math', 'Travel between number systems, fractions, and patterns.', 6),
  ('clockwork-lab', 'Clockwork Lab', 'Logic', 'Build a path through clues, sequences, and clever machines.', 7)
on conflict (id) do update set
  title = excluded.title,
  category = excluded.category,
  description = excluded.description,
  sort_order = excluded.sort_order;

insert into public.quest_nodes(
  id, world_id, title, description, difficulty, xp_reward, node_order, is_boss, unlock_requirements
) values
  ('orbit-of-numbers-01', 'orbit-of-numbers', 'Launch Pad', 'Prepare for a new number journey.', 'Explorer', 20, 1, false, '{"previousNode":null}'),
  ('orbit-of-numbers-02', 'orbit-of-numbers', 'Fraction Moon', 'Explore equal parts on the moon.', 'Explorer', 20, 2, false, '{"previousNode":"orbit-of-numbers-01"}'),
  ('orbit-of-numbers-03', 'orbit-of-numbers', 'Comet Count', 'Count a trail of moving comets.', 'Challenger', 20, 3, false, '{"previousNode":"orbit-of-numbers-02"}'),
  ('orbit-of-numbers-04', 'orbit-of-numbers', 'Planet Patterns', 'Find the rule in a planetary pattern.', 'Challenger', 20, 4, false, '{"previousNode":"orbit-of-numbers-03"}'),
  ('orbit-of-numbers-05', 'orbit-of-numbers', 'Gravity Gate', 'Use several clues to unlock the gate.', 'Master', 20, 5, false, '{"previousNode":"orbit-of-numbers-04"}'),
  ('orbit-of-numbers-06', 'orbit-of-numbers', 'Orbit Guardian', 'Solve the final challenge in orbit.', 'Master', 75, 6, true, '{"previousNode":"orbit-of-numbers-05"}'),
  ('clockwork-lab-01', 'clockwork-lab', 'Workshop Door', 'Begin with a careful observation.', 'Explorer', 20, 1, false, '{"previousNode":null}'),
  ('clockwork-lab-02', 'clockwork-lab', 'Gear Sequence', 'Put the gears in the right order.', 'Explorer', 20, 2, false, '{"previousNode":"clockwork-lab-01"}'),
  ('clockwork-lab-03', 'clockwork-lab', 'Hidden Switch', 'Use clues to find the hidden switch.', 'Challenger', 20, 3, false, '{"previousNode":"clockwork-lab-02"}'),
  ('clockwork-lab-04', 'clockwork-lab', 'Timekeeper Test', 'Reason about what happens next.', 'Challenger', 20, 4, false, '{"previousNode":"clockwork-lab-03"}'),
  ('clockwork-lab-05', 'clockwork-lab', 'Inventor’s Clues', 'Connect clues to solve a mystery.', 'Master', 20, 5, false, '{"previousNode":"clockwork-lab-04"}'),
  ('clockwork-lab-06', 'clockwork-lab', 'Clockwork Guardian', 'Complete the final logic challenge.', 'Master', 75, 6, true, '{"previousNode":"clockwork-lab-05"}')
on conflict (id) do nothing;
