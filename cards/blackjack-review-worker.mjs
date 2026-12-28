import { reviewDecision } from './blackjack-review.mjs';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ analysis: data.map((decision) => ({ move: decision.move, ...reviewDecision(decision) })) });
  } catch {
    self.postMessage({ error: 'Разбор решений недоступен.' });
  }
};
