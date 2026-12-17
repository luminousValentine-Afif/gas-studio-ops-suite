/**
 * @fileoverview Firestore REST API v1 publisher with optimistic updateTime preconditions and atomic batch commits.
 */

function dmFirestoreCollectionName_(baseId) {
  const env = soGetScriptProp_('FIRESTORE_ENV', false).toLowerCase();
  return env === 'prod' ? baseId : `${baseId}${DM_APP_CONFIG.DEV_SUFFIX}`;
}

function dmRequireFirebaseProjectId_() {
  const project = dmActiveProject_();
  const fbId = dmFirebaseIdOf_(project);
  if (!fbId) {
    throw new Error(`Firebase Project ID is not configured for "${project.label}". Set it in ProjectSettings or Script Properties.`);
  }
  if (!DM_FIREBASE_ID_PATTERN.test(fbId)) {
    throw new Error(`Invalid Firebase Project ID "${fbId}".`);
  }
  return fbId;
}

function dmToFirestoreValue_(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(val)) {
      return { timestampValue: val };
    }
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(dmToFirestoreValue_) } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: dmToFirestoreFields_(val) } };
  }
  return { stringValue: String(val) };
}

function dmToFirestoreFields_(obj) {
  const fields = {};
  Object.keys(obj || {}).forEach((k) => {
    fields[k] = dmToFirestoreValue_(obj[k]);
  });
  return fields;
}

function dmFromFirestoreValue_(fv) {
  if (!fv || typeof fv !== 'object') return null;
  if ('nullValue' in fv) return null;
  if ('booleanValue' in fv) return Boolean(fv.booleanValue);
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('timestampValue' in fv) return fv.timestampValue;
  if ('stringValue' in fv) return fv.stringValue;
  if ('arrayValue' in fv) {
    const vals = (fv.arrayValue && fv.arrayValue.values) || [];
    return vals.map(dmFromFirestoreValue_);
  }
  if ('mapValue' in fv) {
    return dmFromFirestoreFields_((fv.mapValue && fv.mapValue.fields) || {});
  }
  return null;
}

function dmFromFirestoreFields_(fields) {
  const out = {};
  Object.keys(fields || {}).forEach((k) => {
    out[k] = dmFromFirestoreValue_(fields[k]);
  });
  return out;
}

function dmFirestoreFetch_(url, method, payload) {
  const options = {
    method: method || 'GET',
    muteHttpExceptions: true,
    headers: {
      Authorization: `Bearer ${ScriptApp.getOAuthToken()}`,
      'Content-Type': 'application/json'
    }
  };
  if (payload !== undefined && payload !== null) {
    options.payload = JSON.stringify(payload);
  }

  const res = UrlFetchApp.fetch(url, options);
  const code = res.getResponseCode();
  const bodyText = res.getContentText() || '';
  let json = null;
  try { json = bodyText ? JSON.parse(bodyText) : null; } catch (err) {}

  return { code, json, bodyText };
}

function dmFirestoreGetDoc_(firebaseProjectId, collection, docId) {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/(default)/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  const res = dmFirestoreFetch_(url, 'GET', null);
  if (res.code === 404) return null;
  if (res.code < 200 || res.code >= 300) {
    const errMsg = (res.json && res.json.error && res.json.error.message) || res.bodyText || `HTTP ${res.code}`;
    throw new Error(`Firestore read failed: ${errMsg}`);
  }
  return {
    updateTime: res.json.updateTime || '',
    data: dmFromFirestoreFields_(res.json.fields || {})
  };
}

function dmFirestorePatchDoc_(firebaseProjectId, collection, docId, doc, updateTime) {
  let url = `https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/(default)/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  if (updateTime) {
    url += `?currentDocument.updateTime=${encodeURIComponent(updateTime)}`;
  } else {
    url += '?currentDocument.exists=false';
  }

  const payload = { fields: dmToFirestoreFields_(doc) };
  const byteSize = JSON.stringify(payload).length;
  if (byteSize > DM_APP_CONFIG.MAX_DOC_BYTES) {
    throw new Error(`Document size (${byteSize} bytes) exceeds safe Firestore limit.`);
  }

  const res = dmFirestoreFetch_(url, 'PATCH', payload);
  if (res.code < 200 || res.code >= 300) {
    const errMsg = (res.json && res.json.error && res.json.error.message) || res.bodyText || `HTTP ${res.code}`;
    throw new Error(`Firestore publish failed: ${errMsg}`);
  }
  return res.json;
}

function dmFirestoreCommitBatch_(firebaseProjectId, docs) {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/(default)/documents:commit`;
  const writes = (docs || []).map((item) => ({
    update: {
      name: `projects/${firebaseProjectId}/databases/(default)/documents/${item.collection}/${item.docId}`,
      fields: dmToFirestoreFields_(item.doc)
    }
  }));

  const res = dmFirestoreFetch_(url, 'POST', { writes });
  if (res.code < 200 || res.code >= 300) {
    const errMsg = (res.json && res.json.error && res.json.error.message) || res.bodyText || `HTTP ${res.code}`;
    throw new Error(`Firestore batch commit failed: ${errMsg}`);
  }
  return res.json;
}

function dmNextEnvelopeMeta_(existingData, savedDocVersion, actorName) {
  const nowIso = new Date().toISOString();
  const prevVersion = existingData && Number(existingData.schemaVersion) ? Number(existingData.schemaVersion) : 0;
  const schemaVersion = Math.max(Number(savedDocVersion) || 0, prevVersion) + 1;
  const createdAt = existingData && existingData.createdAt ? existingData.createdAt : nowIso;
  const publishedBy = existingData && existingData.publishedBy ? existingData.publishedBy : (actorName || 'Publisher');
  const prevHistory = existingData && Array.isArray(existingData.updatedAt) ? existingData.updatedAt : [];
  const updatedAt = [{ date: nowIso, by: actorName || 'Publisher' }].concat(prevHistory).slice(0, DM_MAX_UPDATE_HISTORY);

  return { schemaVersion, createdAt, updatedAt, publishedBy };
}

function dmBuildPreviewForType_(typeId) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const records = dmReadRecords_(entry);
  const doc = dmBuildDocument({
    typeId: entry.id,
    schema: entry.schema,
    records,
    extrasValues: entry.extrasValues,
    meta: {
      schemaVersion: entry.docVersion + 1,
      createdAt: '(assigned on first publish)',
      updatedAt: [{ date: '(assigned on publish)', by: '(current user)' }],
      publishedBy: '(assigned on publish)'
    }
  });

  const issues = dmGetSchemaIssues(entry.schema, records, entry.extrasValues);
  const hash = dmContentFingerprint(doc);
  const collection = dmFirestoreCollectionName_(entry.id);

  return {
    typeId: entry.id,
    collection,
    path: `${collection}/${DM_APP_CONFIG.PUBLISH_DOC_ID}`,
    doc,
    formattedJson: dmFormatCompactJson(doc),
    hash,
    inSync: Boolean(entry.publishedHash && entry.publishedHash === hash),
    issues,
    recordCount: records.length
  };
}

function dmGetPublishDiff_(typeId) {
  const preview = dmBuildPreviewForType_(typeId);
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  const fbId = dmRequireFirebaseProjectId_();
  const remote = dmFirestoreGetDoc_(fbId, preview.collection, DM_APP_CONFIG.PUBLISH_DOC_ID);

  return dmDiffDocuments(remote ? remote.data : null, preview.doc, {
    keyField: entry.schema.shape && entry.schema.shape.keyField ? entry.schema.shape.keyField : ''
  });
}

function dmPublishType_(typeId, actorName, selectedKeys) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const collection = dmFirestoreCollectionName_(entry.id);
  if (DM_APP_CONFIG.PROTECTED_COLLECTIONS.indexOf(entry.id) >= 0) {
    throw new Error(`Collection "${entry.id}" is protected and cannot be overwritten.`);
  }

  const fbId = dmRequireFirebaseProjectId_();
  const records = dmReadRecords_(entry);
  const issues = dmGetSchemaIssues(entry.schema, records, entry.extrasValues);
  if (issues.length > 0) {
    throw new Error(`Publish blocked:\n- ${issues.slice(0, 5).join('\n- ')}`);
  }

  const remote = dmFirestoreGetDoc_(fbId, collection, DM_APP_CONFIG.PUBLISH_DOC_ID);
  const isPartial = Array.isArray(selectedKeys) && selectedKeys.length > 0;
  if (isPartial && !remote) {
    throw new Error('Initial publish must include all records before partial publishing can be used.');
  }

  const meta = dmNextEnvelopeMeta_(remote ? remote.data : null, entry.docVersion, actorName);
  let docToWrite;

  if (isPartial) {
    const keyField = entry.schema.shape && entry.schema.shape.keyField;
    const keySet = new Set(selectedKeys.map(String));
    const subset = records.filter((r) => keySet.has(String(r[keyField])));
    docToWrite = dmMergePartialDocument(remote.data, entry.schema, subset, meta);
  } else {
    docToWrite = dmBuildDocument({
      typeId: entry.id,
      schema: entry.schema,
      records,
      extrasValues: entry.extrasValues,
      meta
    });
  }

  dmFirestorePatchDoc_(fbId, collection, DM_APP_CONFIG.PUBLISH_DOC_ID, docToWrite, remote ? remote.updateTime : '');

  const fullDoc = dmBuildDocument({
    typeId: entry.id,
    schema: entry.schema,
    records,
    extrasValues: entry.extrasValues,
    meta
  });
  const hash = dmContentFingerprint(fullDoc);
  const stamp = dmNowStamp_();

  const ss = dmGetDataSpreadsheet_();
  const metaSheet = dmEnsureMetaSheet_(ss);
  metaSheet.getRange(entry.row, 6, 1, 5).setValues([[
    stamp, actorName, records.length, hash, isPartial ? 'partial' : 'full'
  ]]);
  metaSheet.getRange(entry.row, 14).setValue(meta.schemaVersion);
  dmInvalidateTypeCache_();

  dmLogChange_(actorName, 'Publish to Firestore', entry.id, {
    collection,
    schemaVersion: meta.schemaVersion,
    mode: isPartial ? 'partial' : 'full',
    count: records.length
  });

  return {
    path: `${collection}/${DM_APP_CONFIG.PUBLISH_DOC_ID}`,
    schemaVersion: meta.schemaVersion,
    hash
  };
}

function dmPublishList_(listId, actorName) {
  const list = dmReadLists_().find((l) => l.id === listId);
  if (!list) throw new Error(`Choice List "${listId}" not found.`);

  const collection = dmFirestoreCollectionName_(list.id);
  const fbId = dmRequireFirebaseProjectId_();
  const remote = dmFirestoreGetDoc_(fbId, collection, DM_APP_CONFIG.PUBLISH_DOC_ID);
  const meta = dmNextEnvelopeMeta_(remote ? remote.data : null, list.docVersion, actorName);
  const docToWrite = dmBuildChoiceListDocument(list, meta);

  dmFirestorePatchDoc_(fbId, collection, DM_APP_CONFIG.PUBLISH_DOC_ID, docToWrite, remote ? remote.updateTime : '');

  const hash = dmContentFingerprint(docToWrite);
  const stamp = dmNowStamp_();
  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureListsSheet_(ss);
  sheet.getRange(list.row, 6, 1, 5).setValues([[
    stamp, actorName, list.items.length, hash, meta.schemaVersion
  ]]);
  dmInvalidateListCache_();

  dmLogChange_(actorName, 'Publish choice list', list.id, { collection, schemaVersion: meta.schemaVersion });
  return {
    path: `${collection}/${DM_APP_CONFIG.PUBLISH_DOC_ID}`,
    schemaVersion: meta.schemaVersion,
    hash
  };
}
