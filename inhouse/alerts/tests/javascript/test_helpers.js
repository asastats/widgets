// Stand-ins for Django's /jsi18n/ catalogue (base.html loads it before the page scripts),
// as in the frontend's javascript_tests/test_helpers.js.
global.gettext = (msgid) => msgid;
global.ngettext = (singular, plural, count) => (count == 1 ? singular : plural);
global.pgettext = (context, msgid) => msgid;
global.interpolate = (fmt, obj, named) =>
  named
    ? fmt.replace(/%\(\w+\)s/g, (match) => String(obj[match.slice(2, -2)]))
    : fmt.replace(/%s/g, () => String(obj.shift()));
