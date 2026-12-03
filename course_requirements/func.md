## 3. Functional Requirements

### 3.1 Application Interface

Develop a functional user interface appropriate for your chosen application.

Users must be able to interact with the application through clearly identifiable actions, navigate its relevant functionality, and receive meaningful feedback when performing operations.

The interface should be designed for the intended user and use case.

### 3.2 Database Design

Define at least three meaningfully related data models using Prisma.

Your database schema must:

- Represent the domain of your application.
- Include appropriate primary keys and foreign keys.
- Define meaningful relationships between models.
- Support the application's intended user workflows.
- Include checked-in migrations and usable seed data.

Creating unrelated tables or unused models solely to satisfy the model count does not meet this requirement.

### 3.3 API Endpoints

Implement server-side API endpoints that connect the user interface to the application's data layer.

Your application must demonstrate the following database operations through its API endpoints:

- Create records.
- Retrieve records.
- Update existing records.
- Delete records.

Database operations must be performed through Prisma. The user interface must not connect directly to PostgreSQL.

API endpoints must validate relevant inputs and return appropriate responses for successful and unsuccessful operations.

### 3.4 End-to-End User Workflows

Implement at least two meaningful user workflows that serve the purpose of your application.

A user workflow represents a sequence of actions that allows a user to accomplish an identifiable objective.

For example, in a project management application:

1. A user creates a project and assigns tasks to it.
2. A user updates task progress and retrieves the project's current status.

Your workflows must demonstrate communication between the user interface, API endpoints, Prisma, and PostgreSQL.

At least one workflow must retrieve and display related data from multiple database models.

### 3.5 Data Persistence

Application data must persist beyond browser refreshes and application container restarts.

Configure PostgreSQL with persistent Docker volume storage.

Demonstrate that records created through the application remain available after restarting the containers while retaining the database volume.

### 3.6 Error Handling and Validation

Your application must handle invalid inputs and unsuccessful operations appropriately.

Users should receive meaningful feedback when an operation cannot be completed.

Invalid operations must not create invalid database records or leave related data in an inconsistent state.
