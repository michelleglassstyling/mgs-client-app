const path = require('path');
const express = require('express');
const db = require('./db');
const { loadUser } = require('./auth');
const { layout } = require('./views');
const { startReminders } = require('./reminders');
const { startCalendar } = require('./calendar');

const app = express();
app.set('trust proxy', 1); // Railway sits in front of the app
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(loadUser);

app.get('/health', (req, res) => res.send('ok'));
app.use('/hooks', require('./routes-hooks'));
app.use(require('./url').toHomeAddress);
app.use('/admin', require('./routes-admin'));
app.use('/', require('./routes-client'));

app.use((req, res) => res.status(404).send(layout({ title: 'Not found', body: '<section class="card lux center"><h1>That page is not here</h1><a class="btn" href="/">Go home</a></section>', user: req })));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).send(layout({ title: 'Something went wrong', body: '<section class="card lux center"><h1>Something went wrong</h1><p>Please try again in a moment. If it keeps happening, send me a message on Voxer.</p><a class="btn" href="/">Go home</a></section>' }));
});

const port = Number(process.env.PORT || 3000);
db.migrate()
  .then(() => {
    app.listen(port, () => console.log(`Client app running on port ${port}`));
    startReminders();
    startCalendar();
  })
  .catch((err) => {
    console.error('Could not start:', err);
    process.exit(1);
  });
