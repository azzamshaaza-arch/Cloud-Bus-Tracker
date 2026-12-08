// Aya: creates the Service 2 + favorites tables (Shehab's setup-shehab.js creates his). Safe to run again.
// npm run setup:aya
require('dotenv').config();
const { CreateTableCommand, DescribeTableCommand, waitUntilTableExists } = require('@aws-sdk/client-dynamodb');
const { db, T } = require('../db');

const S = name => ({ AttributeName: name, AttributeType: 'S' });
const key = (hash, range) => [{ AttributeName: hash, KeyType: 'HASH' }, ...(range ? [{ AttributeName: range, KeyType: 'RANGE' }] : [])];
const index = (IndexName, hash, range) => ({ IndexName, KeySchema: key(hash, range), Projection: { ProjectionType: 'ALL' } });

const TABLES = [
  // RouteIndex: "all timetables of route X" = one Query.
  { TableName: T.timetables, KeySchema: key('timetableId'), AttributeDefinitions: [S('timetableId'), S('routeId')],
    GlobalSecondaryIndexes: [index('RouteIndex', 'routeId')] },
  // StopTimeIndex: "next departures from stop X after time T" = one Query (dowTime = "1#07:30": day, then time).
  // TimetableIndex: "all departures of timetable Y" (timetable page, delete cascade, duplicate check).
  { TableName: T.departures, KeySchema: key('departureId'),
    AttributeDefinitions: [S('departureId'), S('stopId'), S('dowTime'), S('timetableId')],
    GlobalSecondaryIndexes: [index('StopTimeIndex', 'stopId', 'dowTime'), index('TimetableIndex', 'timetableId', 'dowTime')] },
  // Few items: Scan + filter on the active time window.
  { TableName: T.announcements, KeySchema: key('announcementId'), AttributeDefinitions: [S('announcementId')] },
  // Shaza's favorites: Query by the logged-in user; ownership and "no duplicates" come from the key.
  { TableName: T.favorites, KeySchema: key('userId', 'stopId'), AttributeDefinitions: [S('userId'), S('stopId')] }
];

(async () => {
  for (const table of TABLES) {
    try { await db.send(new DescribeTableCommand({ TableName: table.TableName })); console.log('Exists:', table.TableName); continue; }
    catch (e) { if (e.name !== 'ResourceNotFoundException') throw e; }
    await db.send(new CreateTableCommand({ ...table, BillingMode: 'PAY_PER_REQUEST' }));
    await waitUntilTableExists({ client: db, maxWaitTime: 60 }, { TableName: table.TableName });
    console.log('Created:', table.TableName);
  }
})().catch(e => { console.error(e.name + ': table setup failed. Check DYNAMODB_ENDPOINT and that Floci is running.'); process.exitCode = 1; });
