// Hand-built courses. Each course is a JSON file in src/courses/ (see the hole format in core.js,
// or make holes with editor.html). build.py puts them into the page; Node reads the folder.
(function (FL, list) { for (const c of list) FL.addCourse(c); })(
  typeof FL !== 'undefined' ? FL : require('./core.js'),
  typeof window === 'undefined'
    ? require('fs').readdirSync(__dirname + '/courses').filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(require('fs').readFileSync(__dirname + '/courses/' + f, 'utf8')))
    : /*COURSES*/[]
);
if (typeof module !== 'undefined') module.exports = {};
