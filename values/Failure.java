package org.friel.functions.v3;

/** Validation failure tied to a portable declaration or node. */
public final class Failure extends IllegalArgumentException {
  public final int status;
  public final String code;
  public final String owner;

  public Failure(int status, String code, String message) {
    this(status, code, message, "");
  }

  public Failure(int status, String code, String message, String owner) {
    super(message);
    this.status = status;
    this.code = code;
    this.owner = owner;
  }
}
