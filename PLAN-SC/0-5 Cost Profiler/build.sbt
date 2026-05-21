name := "scoring-cost-profiler"
version := "0.1.0"
scalaVersion := "2.12.18"

resolvers ++= Seq(
  "Sonatype Releases" at "https://oss.sonatype.org/content/repositories/releases/",
  "Sonatype Snapshots" at "https://oss.sonatype.org/content/repositories/snapshots/",
  "Sonatype S01 Releases" at "https://s01.oss.sonatype.org/content/repositories/releases/",
  "Sonatype S01 Snapshots" at "https://s01.oss.sonatype.org/content/repositories/snapshots/",
  "Ergo Maven" at "https://maven.pkg.github.com/ergoplatform/*"
)

libraryDependencies ++= Seq(
  "org.ergoplatform" %% "ergo-appkit" % "5.0.4",
  "org.scalatest"    %% "scalatest"   % "3.2.17" % Test
)

// Force scrypto to a released version if the SNAPSHOT is unavailable
dependencyOverrides += "org.scorexfoundation" %% "scrypto" % "2.3.0"
