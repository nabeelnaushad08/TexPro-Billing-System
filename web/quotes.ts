import { today } from '../shared/calc';

/** One line for each day, the same for everybody. Written for this system, so nobody is misquoted. */
const QUOTES = [
  'Small jobs finished today make big days possible tomorrow.', 'Do the next thing well. The rest will follow.', 'A customer remembers who kept their word.', 'Start with the hardest one. The day gets lighter after that.',
  'Good work is quiet, and it always gets noticed.', 'Careful hands make fewer mistakes and happier shops.', 'You do not need a perfect day, only a steady one.', 'Every order is somebody trusting us.',
  'One right count is worth ten fast ones.', 'Progress is made one finished job at a time.', 'Be the person others are glad to work with.', 'A promise kept on time is the best advertisement.',
  'Tidy work today saves a long search tomorrow.', 'Energy comes after you begin, not before.', 'Look after the details and the business looks after itself.', 'When it is busy, go one by one.',
  'Ask early. A small question can save a big mistake.', 'The best time to finish it is now.', 'Honest work lets you sleep well.', 'Strong teams are built from small kindnesses.',
  'Yesterday is billed and closed. Today is a new page.', 'Speed is good. Right the first time is faster.', 'Every shop you help grow helps us grow.', 'Discipline is choosing what matters over what is easy.',
  'Great results are ordinary work, done every day.', 'Smile first. It makes the next hour easier.', 'If it takes two minutes, do it now.', 'Your effort today is somebody else’s easy morning.',
  'Learn one new thing about your work today.', 'Patience and practice beat luck.', 'Leave each job a little better than you found it.', 'Quality is respect that a customer can hold.',
  'A clear list makes a calm mind.', 'Finish what you started, then start what is next.', 'Trust is earned in drops, order by order.', 'Do it so well that nobody needs to check it.',
  'Hard days teach what easy days cannot.', 'Good habits carry you when the mood does not.', 'Every big company began with one careful sale.', 'Listen well. Half of good service is hearing.',
  'You are closer than you were yesterday.', 'Take care of time and it will take care of you.', 'Mistakes are fine. Hiding them is not.', 'Together we carry more than any one of us can.',
  'Be proud of work you would sign your name on.', 'A calm answer solves more than a loud one.', 'Keep going. Steady steps cover long roads.', 'What you do every day matters more than what you do once.',
  'Help someone today, even in a small way.', 'The work you avoid is usually the work that matters.', 'Think of the person who opens the parcel.', 'Success likes people who show up prepared.',
  'Make today a day you can point to.', 'Rest when you are done, not when you are halfway.', 'Good service is remembered long after the price.', 'New day, clean start, full effort.',
  'Be on time. It tells people they matter.', 'The goal is not to be busy. The goal is to be done.', 'Bring your best, even to the small things.', 'End the day with one thing you are proud of.',
];
export const quoteOf = (day = today()) => QUOTES[Math.floor(Date.parse(day) / 864e5) % QUOTES.length];
