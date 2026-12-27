// Expo's Android modules ship inside node_modules (<package>/local-maven-repo) and
// are not on Maven Central. Gradle still asks Maven Central first, and when
// Central rate-limits the build machine (HTTP 429) Gradle fails instead of moving
// on to the local repository. EAS builds failed this way on 2026-12-27.
// This plugin (1) tells Gradle never to ask Maven Central for Expo's groups and
// (2) lets Gradle retry the other downloads that get a 429.
const { withGradleProperties, withProjectBuildGradle } = require('expo/config-plugins');

const MARKER = '// otoch: keep Expo modules off Maven Central';
const FILTER = `
${MARKER}
allprojects {
  repositories.configureEach { repo ->
    if (repo instanceof MavenArtifactRepository && repo.url.toString().contains("repo.maven.apache.org")) {
      repo.content {
        excludeGroupByRegex "host\\\\.exp\\\\.exponent.*"
        excludeGroupByRegex "expo\\\\.modules.*"
      }
    }
  }
}
`;

const RETRIES = {
  'org.gradle.internal.repository.max.tentatives': '8',
  'org.gradle.internal.repository.initial.backoff': '1000',
};

module.exports = function withMavenCentralFilter(config) {
  config = withProjectBuildGradle(config, (c) => {
    if (c.modResults.language === 'groovy' && !c.modResults.contents.includes(MARKER)) {
      c.modResults.contents += FILTER;
    }
    return c;
  });
  return withGradleProperties(config, (c) => {
    for (const [key, value] of Object.entries(RETRIES)) {
      const item = c.modResults.find((p) => p.type === 'property' && p.key === key);
      if (item) item.value = value;
      else c.modResults.push({ type: 'property', key, value });
    }
    return c;
  });
};
