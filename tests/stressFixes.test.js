/**
 * Fixes from the stress test (1,000 visitors): many visitors asking for the same thing at once must cause ONE call
 * to the price provider, and a failed provider call must not make every visitor wait again.
 */
const yf = require('yahoo-finance2').default;
const marketDataService = require('../src/services/marketDataService');

afterEach(() => jest.restoreAllMocks());

describe('single-flight provider calls', () => {
  it('50 visitors asking for the same price at once cause one provider call, and all get the answer', async () => {
    const quote = jest.spyOn(yf, 'quote').mockImplementation(() => new Promise((r) => {
      setTimeout(() => r({ regularMarketPrice: 123.45, shortName: 'Stress Ltd', currency: 'INR' }), 30);
    }));
    const answers = await Promise.all(Array.from({ length: 50 }, () => marketDataService.fetchQuote('STRESSTEST.NS')));
    expect(quote).toHaveBeenCalledTimes(1);
    expect(answers.every((a) => a.price === 123.45)).toBe(true);
  });

  it('remembers a failed results-date lookup instead of asking again for every visitor', async () => {
    const summary = jest.spyOn(yf, 'quoteSummary').mockRejectedValue(new Error('Too Many Requests'));
    expect(await marketDataService.getEarningsDates('FAILTEST.NS')).toEqual([]);
    expect(await marketDataService.getEarningsDates('FAILTEST.NS')).toEqual([]);
    expect(summary).toHaveBeenCalledTimes(1);
  });
});
