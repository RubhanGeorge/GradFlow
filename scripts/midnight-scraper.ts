import 'dotenv/config';
import process from 'node:process';
import { runOpportunityScrape } from './opportunity-scraper';

runOpportunityScrape()
  .then(result => {
    console.log('[MIDNIGHT SCRAPER] Completed:', result);
  })
  .catch(error => {
    console.error('[MIDNIGHT SCRAPER] Failed:', error);
    process.exitCode = 1;
  });
