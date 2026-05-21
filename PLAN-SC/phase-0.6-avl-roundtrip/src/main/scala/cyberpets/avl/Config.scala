package cyberpets.avl

import java.io.{File, FileInputStream}
import java.util.Properties

/**
 * Loads configuration from .env file.
 * Falls back to system environment variables.
 */
object Config {
  private val props = new Properties()

  def load(): Unit = {
    val envFile = new File(".env")
    if (envFile.exists()) {
      val fis = new FileInputStream(envFile)
      try {
        props.load(fis)
      } finally {
        fis.close()
      }
    }
  }

  def get(key: String): String = {
    val v = props.getProperty(key)
    if (v != null && v.nonEmpty) v
    else {
      val envVal = sys.env.getOrElse(key, "")
      if (envVal.nonEmpty) envVal
      else throw new RuntimeException(s"Missing config: $key — set in .env or environment")
    }
  }

  def getOpt(key: String): Option[String] = {
    val v = props.getProperty(key)
    if (v != null && v.nonEmpty) Some(v)
    else sys.env.get(key).filter(_.nonEmpty)
  }

  lazy val nodeUrl: String       = get("ERGO_NODE_URL")
  lazy val nodeApiKey: String    = get("ERGO_NODE_API_KEY")
  lazy val mnemonic: String      = get("ERGO_WALLET_MNEMONIC")
  lazy val networkType: String   = getOpt("ERGO_NETWORK").getOrElse("mainnet")
  lazy val plasmaDbPath: String  = getOpt("PLASMA_DB_PATH").getOrElse("./plasma-db")
  lazy val minBoxValue: Long     = getOpt("MIN_BOX_VALUE").map(_.toLong).getOrElse(1000000L)
}
