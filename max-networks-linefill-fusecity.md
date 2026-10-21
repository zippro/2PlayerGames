# MAX ad networks: Line Fill + Fuse City

Goal: every MAX ad unit of `com.nar.linefill` and `com.nar.fusecity` gets the same networks as the live siblings: ADMOB_BIDDING, FACEBOOK_NETWORK, MINTEGRAL_BIDDING, TIKTOK_BIDDING (Pangle), UNITY_BIDDING.
Written through the MAX Management API (`POST https://o.applovin.com/mediation/v1/ad_unit/<id>`) and read back with `GET ...?fields=ad_network_settings`.

## Status 2026-10-24

| Network | Line Fill | Fuse City | Notes |
|---|---|---|---|
| AdMob (ADMOB_BIDDING) | ✅ live on all 6 units | ✅ live on all 6 units | Ad units created 2026-10-24, "partner bidding" ticked |
| Meta (FACEBOOK_NETWORK) | ⏳ | ⏳ | No Chrome session on business.facebook.com |
| Mintegral (MINTEGRAL_BIDDING) | ⏳ | ⏳ | No Chrome session on dev.mintegral.com |
| Pangle (TIKTOK_BIDDING) | ⏳ | ⏳ | No Chrome session on pangleglobal.com |
| Unity (UNITY_BIDDING) | ⏳ | ⏳ | No Chrome session on cloud.unity.com |

## AdMob (publisher pub-0285065574920552)

Ad units are named `MAX Interstitial Bidding` / `MAX Rewarded Bidding` / `MAX Banner Bidding`.

| App | Platform | AdMob app id | Format | AdMob ad unit | MAX ad unit |
|---|---|---|---|---|---|
| Line Fill | Android | ca-app-pub-0285065574920552~7683705350 | Interstitial | ca-app-pub-0285065574920552/3461674725 | 5eddef9600a4ba57 |
| Line Fill | Android | | Rewarded | ca-app-pub-0285065574920552/5185693628 | d29d910a07258a87 |
| Line Fill | Android | | Banner | ca-app-pub-0285065574920552/6498901604 | d44e3edd221aebdc |
| Line Fill | iOS | ca-app-pub-0285065574920552~4484942358 | Interstitial | ca-app-pub-0285065574920552/3872738262 | e6fec4669b995280 |
| Line Fill | iOS | | Rewarded | ca-app-pub-0285065574920552/5788455167 | 86ff377fd75798f4 |
| Line Fill | iOS | | Banner | ca-app-pub-0285065574920552/4475373499 | 22c74c4bc0769d4e |
| Fuse City | Android | ca-app-pub-0285065574920552~9047768238 | Interstitial | ca-app-pub-0285065574920552/9536128489 | 52c9c04208b4145f |
| Fuse City | Android | | Rewarded | ca-app-pub-0285065574920552/2559530286 | bff4e0fc02e3dc8e |
| Fuse City | Android | | Banner | ca-app-pub-0285065574920552/8933493250 | 5c0655e046b5ddc2 |
| Fuse City | iOS | ca-app-pub-0285065574920552~3499928089 | Interstitial | ca-app-pub-0285065574920552/5755917146 | c636dee1740d23b5 |
| Fuse City | iOS | | Rewarded | ca-app-pub-0285065574920552/7229403038 | f26b617c5f4e3052 |
| Fuse City | iOS | | Banner | ca-app-pub-0285065574920552/6741695755 | 2558537b5b965cd1 |
