
import 'dotenv/config';
import process from 'node:process';
import express from 'express';
import { createServer } from 'node:http';
import {
  getAdminAuth,
  getAdminFirestore,
  runOpportunityScrape
} from './scripts/opportunity-scraper';

const app = express();
const server = createServer(app);
const PORT = Number(process.env.PORT || 3000);

const requestBuckets = new Map<
  string,
  { count: number; resetAt: number }
>();

app.use(express.json({ limit: '16kb' }));

async function requireAdmin(
  request: express.Request,
  response: express.Response,
  next: express.NextFunction
) {
  const authorization = request.headers.authorization;

  if (!authorization?.startsWith('Bearer ')) {
    response.status(401).json({
      error: 'Authentication required.'
    });
    return;
  }

  try {
    const token = await getAdminAuth().verifyIdToken(
      authorization.slice(7),
      true
    );

    if (token.email_verified !== true) {
      response.status(403).json({
        error: 'A verified email account is required.'
      });
      return;
    }

    const adminDoc = await getAdminFirestore()
      .doc(`admins/${token.uid}`)
      .get();

    if (!adminDoc.exists) {
      response.status(403).json({
        error: 'Administrator access required.'
      });
      return;
    }

    next();
  } catch (error) {
    console.error('[API] Admin token verification failed:', error);

    response.status(401).json({
      error: 'Invalid or expired authentication token.'
    });
  }
}

// Scrape opportunities
app.post(
  '/api/scrape-opportunities',
  requireAdmin,
  async (_request, response) => {
    try {
      response.json(await runOpportunityScrape());
    } catch (error) {
      console.error('[API] Opportunity scrape failed:', error);

      response.status(500).json({
        error: 'The opportunity scrape failed. Check server logs for details.'
      });
    }
  }
);

// Submit institutional domain request
app.post('/api/domain-requests', async (request, response) => {
  const clientIp =
    request.ip ?? request.socket.remoteAddress ?? 'unknown';

  const now = Date.now();

  if (requestBuckets.size > 1000) {
    for (const [ip, bucketEntry] of requestBuckets) {
      if (bucketEntry.resetAt <= now) {
        requestBuckets.delete(ip);
      }
    }
  }

  const bucket = requestBuckets.get(clientIp);

  if (bucket && now < bucket.resetAt && bucket.count >= 5) {
    response.status(429).json({
      error: 'Too many requests. Please try again later.'
    });
    return;
  }

  requestBuckets.set(
    clientIp,
    bucket && now < bucket.resetAt
      ? {
          count: bucket.count + 1,
          resetAt: bucket.resetAt
        }
      : {
          count: 1,
          resetAt: now + 60 * 60 * 1000
        }
  );

  const email =
    typeof request.body?.email === 'string'
      ? request.body.email.trim().toLowerCase()
      : '';

  const domain =
    typeof request.body?.domain === 'string'
      ? request.body.domain.trim().toLowerCase()
      : '';

  const institution =
    typeof request.body?.institution === 'string'
      ? request.body.institution.trim()
      : '';

  if (
    email.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    domain.length > 120 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain) ||
    institution.length < 2 ||
    institution.length > 150 ||
    email.split('@')[1] !== domain
  ) {
    response.status(400).json({
      error: 'Provide a valid institutional name, email, and matching email domain.'
    });
    return;
  }

  try {
    await getAdminFirestore()
      .collection('domain_requests')
      .add({
        email,
        domain,
        institution,
        status: 'pending',
        createdAt: new Date().toISOString()
      });

    response.status(201).json({
      success: true
    });
  } catch (error) {
    console.error('[API] Could not store domain request:', error);

    response.status(500).json({
      error: 'Could not submit the request. Please try again later.'
    });
  }
});

// Get pending domain requests
app.get(
  '/api/domain-requests',
  requireAdmin,
  async (_request, response) => {
    try {
      const requests = await getAdminFirestore()
        .collection('domain_requests')
        .where('status', '==', 'pending')
        .limit(100)
        .get();

      response.json(
        requests.docs.map(document => ({
          id: document.id,
          ...document.data()
        }))
      );
    } catch (error) {
      console.error('[API] Could not load domain requests:', error);

      response.status(500).json({
        error: 'Could not load domain requests.'
      });
    }
  }
);

// Approve or reject domain request
app.patch(
  '/api/domain-requests/:requestId',
  requireAdmin,
  async (request, response) => {
    const { requestId } = request.params;
    const decision = request.body?.decision;

    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(requestId) ||
      !['approve', 'reject'].includes(decision)
    ) {
      response.status(400).json({
        error: 'Invalid request or decision.'
      });
      return;
    }

    try {
      const firestore = getAdminFirestore();

      const requestRef = firestore
        .collection('domain_requests')
        .doc(requestId);

      const requestSnapshot = await requestRef.get();

      if (
        !requestSnapshot.exists ||
        requestSnapshot.data()?.status !== 'pending'
      ) {
        response.status(404).json({
          error: 'Pending domain request not found.'
        });
        return;
      }

      const requestData = requestSnapshot.data();

      if (
        !requestData ||
        typeof requestData.domain !== 'string' ||
        typeof requestData.institution !== 'string'
      ) {
        response.status(500).json({
          error: 'Domain request record is invalid.'
        });
        return;
      }

      const batch = firestore.batch();

      if (decision === 'approve') {
        const domainRef = firestore
          .collection('whitelisted_domains')
          .doc(
            requestData.domain.replace(/[^a-zA-Z0-9.-]/g, '_')
          );

        batch.set(
          domainRef,
          {
            domain: requestData.domain,
            collegeName: requestData.institution,
            status: 'active',
            addedAt: new Date().toISOString()
          },
          { merge: true }
        );
      }

      batch.update(requestRef, {
        status: decision === 'approve' ? 'approved' : 'rejected',
        reviewedAt: new Date().toISOString()
      });

      await batch.commit();

      response.json({
        success: true
      });
    } catch (error) {
      console.error('[API] Could not review domain request:', error);

      response.status(500).json({
        error: 'Could not review the domain request.'
      });
    }
  }
);

// Start server
async function start() {
  const vite = await (await import('vite')).createServer({
    server: {
      middlewareMode: true,
      ws: { server },
      allowedHosts: process.env.VITE_ALLOWED_HOSTS
        ?.split(',')
        .map(host => host.trim())
        .filter(Boolean)
    }
  });

  app.use(vite.middlewares);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`GradFlow server listening on port ${PORT}`);
  });
}

start().catch(error => {
  console.error('[SERVER] Startup failed:', error);
  process.exitCode = 1;
});
