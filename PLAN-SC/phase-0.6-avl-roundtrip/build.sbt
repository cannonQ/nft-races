name := "phase-0.6-avl-roundtrip"
version := "0.1.0"
scalaVersion := "2.12.18"

// Plasma-Toolkit 1.0.4 + AppKit 6.0-SNAPSHOT from Cheese (lib/ folder)
// sbt auto-detects JARs in lib/ -- no Maven coordinates needed for those two

libraryDependencies ++= Seq(
  "org.scalatest"   %% "scalatest"   % "3.2.17" % Test,
  "org.slf4j"        % "slf4j-jdk14" % "1.7.36",
  "javax.xml.bind"   % "jaxb-api"    % "2.4.0-b180830.0359"
)

resolvers ++= Seq(
  "New Sonatype Releases" at "https://s01.oss.sonatype.org/content/repositories/releases/",
  "Sonatype Releases"     at "https://oss.sonatype.org/content/repositories/releases/",
  "Sonatype Snapshots"    at "https://oss.sonatype.org/content/repositories/snapshots/",
  "Bintray"               at "https://jcenter.bintray.com/"
)

fork := true
javaOptions ++= Seq("-Xmx2g")
