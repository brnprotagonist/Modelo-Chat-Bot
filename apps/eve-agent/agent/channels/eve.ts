import { eveChannel } from 'eve/channels/eve';
import { httpBasic, localDev } from 'eve/channels/auth';

export default eveChannel({
  auth: [
    httpBasic(
      {
        username: process.env.EVE_AGENT_BASIC_USERNAME ?? 'pulso-api',
        password: process.env.EVE_AGENT_BASIC_PASSWORD ?? '',
      },
      { realm: 'pulso-sales-agent' },
    ),
    localDev(),
  ],
  audience: 'private',
});
