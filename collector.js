import admin from 'firebase-admin';

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

const db = admin.firestore();

const EXTERNAL_TRACKERS = [
  'Buscapé',
  'Zoom',
  'JáCotei',
  'Google Shopping',
  'Promobit',
  'Pelando',
  'Reduza',
];

function simulateTrackerPrices(productName) {
  const base = Math.max(199, 600 + productName.length * 19);

  return EXTERNAL_TRACKERS.map((store, index) => ({
    store,
    price: Number((base + index * 31).toFixed(2)),
    url: `https://www.google.com/search?q=${encodeURIComponent(productName + ' ' + store)}`,
    type: 'comparador',
  }));
}

function simulateStorePrices(sources = [], productName = '') {
  const base = Math.max(199, 650 + productName.length * 17);

  return sources.slice(0, 8).map((source, index) => ({
    store: source.store,
    price: Number((base + index * 27 + (source.type === 'oficial' ? 12 : 0)).toFixed(2)),
    url: source.url || '',
    type: source.type || 'marketplace',
  }));
}

async function processJob(jobDoc) {
  const job = jobDoc.data();
  const productId = job.productId;
  const productName = job.productName || 'Produto';

  const trackerEntries = simulateTrackerPrices(productName);
  const sourceEntries = simulateStorePrices(job.sources || [], productName);

  const allEntries = [...trackerEntries, ...sourceEntries];

  const batch = db.batch();

  for (const entry of allEntries) {
    const ref = db.collection('price_history').doc();
    batch.set(ref, {
      productId,
      store: entry.store,
      price: entry.price,
      url: entry.url,
      type: entry.type,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      sourceJobId: jobDoc.id,
    });
  }

  batch.update(jobDoc.ref, {
    status: 'done',
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    processedCount: allEntries.length,
  });

  await batch.commit();
  console.log(`Job ${jobDoc.id} processado com ${allEntries.length} entradas.`);
}

async function run() {
  const snapshot = await db
    .collection('collection_jobs')
    .where('status', '==', 'queued')
    .get();

  if (snapshot.empty) {
    console.log('Nenhum job pendente.');
    return;
  }

  for (const jobDoc of snapshot.docs) {
    try {
      await jobDoc.ref.update({
        status: 'processing',
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      await processJob(jobDoc);
    } catch (err) {
      console.error(`Erro no job ${jobDoc.id}:`, err);
      await jobDoc.ref.update({
        status: 'error',
        errorMessage: String(err?.message || err),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
