/** Dec 21 finalized Casual weather pair; the Nov 27 manual settlement is a negative example. */

export const VRF_PROGRAM_ID = "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz";

function devnetTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export const REQUEST_SIGNATURE =
  '3BHH1K8LDTyvw9XinieAbQQUSchCCxT2WDUC332tdjRehaHbnf6mwWnH2pZaJKMYP9imrFGszM23LkZrbNfw8G7X';

const DEBUG_SETTLE_SIGNATURE =
  "5L1T7mZLDpqrRFRMb4c6ZpELbvzZZfxRAhviGwjoPm8XrfaozLMy5WUnj54UZnVeqH4SXVNSR49dKdGHj1xzCgJ4";

/** RequestWeatherRandomness reaching the MagicBlock VRF queue via CPI. */
export const VRF_REQUEST_URL = devnetTx(REQUEST_SIGNATURE);

/** The oracle callback that fulfilled the Dec 21 request, recorded for fallback. */
export const RECORDED_CALLBACK_URL = devnetTx(
  '5KzhdiyuAq1x3pua47WgD91Hi4TQJBJ1kd5ehJGEqrg71Vm8BVDskHUxDrhSDSgdVr5mtNU8VQpe4C5eygoaXjHz',
);

/** A manual debug settlement — fog applied by the dev path, NOT the oracle callback. */
export const VRF_DEBUG_SETTLE_URL = devnetTx(DEBUG_SETTLE_SIGNATURE);
