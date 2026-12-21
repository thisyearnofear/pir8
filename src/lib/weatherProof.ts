/** Dec 21 finalized active-Voyage weather pair; the Nov 27 manual settlement is a negative example. */

export const VRF_PROGRAM_ID = "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz";

function devnetTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export const REQUEST_SIGNATURE =
  '292Pzygp9tGgsLcbaWam71vXQeyppiEABwfzrnWnnKCKSWpL2Fw9QN7PaQYQaLsXi1PaZh6vGQMjebRdMcarf4FG';

const DEBUG_SETTLE_SIGNATURE =
  "5L1T7mZLDpqrRFRMb4c6ZpELbvzZZfxRAhviGwjoPm8XrfaozLMy5WUnj54UZnVeqH4SXVNSR49dKdGHj1xzCgJ4";

/** RequestWeatherRandomness reaching the MagicBlock VRF queue via CPI. */
export const VRF_REQUEST_URL = devnetTx(REQUEST_SIGNATURE);

/** The oracle callback that fulfilled the Dec 21 request, recorded for fallback. */
export const RECORDED_CALLBACK_URL = devnetTx(
  'pp5GRRndoQan1HwXi26p5dp9F3BHzhyjtSVGvhLFpAWa8RActvCF4EotCyHb9fEGXbRnWfPLxDSzSH8pZpyoMCn',
);

/** Round wrap that activated the queued Calm forecast. */
export const VOYAGE_FORECAST_ACTIVATION_URL = devnetTx(
  'i9zCNvTbVUwqBJNBhZF1Tfo3WxdbQFx9v1XBC2AHPi2BV2wLrUvQvK6Wapoyn1XhRHVG5rmxpfQiM41xZ9yVXG9',
);

/** Round wrap whose settlement logs used the oracle-priced Calm rate. */
export const VOYAGE_ORACLE_RATE_URL = devnetTx(
  '5vAhBd8WMGKA7iWShRJ1rrRuuZa35tPzLPpSp1nGsCAZ1uqaS9kKCwxuUpDhsMaCEWkmAWt7aUEoq3oSWVj4Tot1',
);

/** A manual debug settlement — fog applied by the dev path, NOT the oracle callback. */
export const VRF_DEBUG_SETTLE_URL = devnetTx(DEBUG_SETTLE_SIGNATURE);
